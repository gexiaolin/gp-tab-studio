use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{Emitter, Manager};

const SUPPORTED_TAB_EXTENSIONS: &[&str] = &[
    "gp", "gp3", "gp4", "gp5", "gpx", "tex", "alphatex", "xml", "musicxml", "mxl",
];

const MAX_TAB_FILE_BYTES: u64 = 50 * 1024 * 1024; // 50 MB safety limit
const MAX_SCAN_DEPTH: usize = 6;
const MAX_SCAN_RESULTS: usize = 500;

struct OpenFileState {
    pending: Mutex<Vec<String>>,
    frontend_ready: AtomicBool,
}

impl Default for OpenFileState {
    fn default() -> Self {
        Self {
            pending: Mutex::new(Vec::new()),
            frontend_ready: AtomicBool::new(false),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeTabFilePayload {
    path: String,
    file_name: String,
    bytes: Vec<u8>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ScannedTabEntry {
    path: String,
    file_name: String,
    relative_path: String,
    size: u64,
}

fn is_supported_tab_path(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| {
            let lower = ext.to_ascii_lowercase();
            SUPPORTED_TAB_EXTENSIONS.iter().any(|allowed| *allowed == lower)
        })
        .unwrap_or(false)
}

fn scan_directory_recursive(
    root: &Path,
    current: &Path,
    depth: usize,
    out: &mut Vec<ScannedTabEntry>,
) {
    if depth > MAX_SCAN_DEPTH || out.len() >= MAX_SCAN_RESULTS {
        return;
    }

    let entries = match fs::read_dir(current) {
        Ok(rd) => rd,
        Err(_) => return,
    };

    for entry in entries.flatten() {
        if out.len() >= MAX_SCAN_RESULTS {
            break;
        }
        let path = entry.path();
        let file_name = entry.file_name().to_string_lossy().into_owned();

        // Skip hidden folders and heavy build/dependency directories
        if file_name.starts_with('.') || file_name == "node_modules" || file_name == "target" {
            continue;
        }

        let metadata = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };

        if metadata.is_dir() {
            scan_directory_recursive(root, &path, depth + 1, out);
        } else if metadata.is_file() && is_supported_tab_path(&path) {
            let relative_path = path
                .strip_prefix(root)
                .unwrap_or(&path)
                .to_string_lossy()
                .into_owned();

            out.push(ScannedTabEntry {
                path: path.to_string_lossy().into_owned(),
                file_name,
                relative_path,
                size: metadata.len(),
            });
        }
    }
}

#[tauri::command]
async fn read_tab_file(path: String) -> Result<NativeTabFilePayload, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file_path = PathBuf::from(&path);
        if !file_path.is_file() {
            return Err(format!("文件不存在或不可访问: {path}"));
        }
        if !is_supported_tab_path(&file_path) {
            return Err(format!("不支持的曲谱文件格式: {path}"));
        }

        let metadata = fs::metadata(&file_path).map_err(|e| format!("无法读取文件信息: {e}"))?;
        if metadata.len() > MAX_TAB_FILE_BYTES {
            return Err("文件体积超过 50 MB 限制".to_string());
        }

        let bytes = fs::read(&file_path).map_err(|e| format!("读取文件失败: {e}"))?;
        let file_name = file_path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "untitled.gp".to_string());

        Ok(NativeTabFilePayload {
            path,
            file_name,
            bytes,
        })
    })
    .await
    .map_err(|e| format!("后台读取任务失败: {e}"))?
}

#[tauri::command]
async fn scan_tab_folder(dir_path: String) -> Result<Vec<ScannedTabEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(&dir_path);
        if !root.is_dir() {
            return Err(format!("文件夹不存在或不可访问: {dir_path}"));
        }

        let mut results = Vec::new();
        scan_directory_recursive(&root, &root, 0, &mut results);
        results.sort_by(|a, b| a.relative_path.to_lowercase().cmp(&b.relative_path.to_lowercase()));
        Ok(results)
    })
    .await
    .map_err(|e| format!("后台目录扫描失败: {e}"))?
}

#[tauri::command]
fn take_pending_open_files(state: tauri::State<'_, OpenFileState>) -> Vec<String> {
    state.frontend_ready.store(true, Ordering::SeqCst);
    let mut guard = state.pending.lock().unwrap_or_else(|e| e.into_inner());
    std::mem::take(&mut *guard)
}

fn collect_cli_tab_paths() -> Vec<String> {
    std::env::args()
        .skip(1)
        .filter_map(|arg| {
            let p = PathBuf::from(&arg);
            if p.is_file() && is_supported_tab_path(&p) {
                Some(p.to_string_lossy().into_owned())
            } else {
                None
            }
        })
        .collect()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_state = OpenFileState::default();
    let cli_paths = collect_cli_tab_paths();
    if !cli_paths.is_empty() {
        if let Ok(mut guard) = initial_state.pending.lock() {
            guard.extend(cli_paths);
        }
    }

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(initial_state)
        .invoke_handler(tauri::generate_handler![
            read_tab_file,
            scan_tab_folder,
            take_pending_open_files
        ])
        .build(tauri::generate_context!())
        .expect("error while building GP Tab Studio");

    app.run(|app_handle, event| {
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        if let tauri::RunEvent::Opened { urls } = event {
            let paths: Vec<String> = urls
                .into_iter()
                .filter_map(|url| url.to_file_path().ok())
                .filter(|p| p.is_file() && is_supported_tab_path(p))
                .map(|p| p.to_string_lossy().into_owned())
                .collect();

            if !paths.is_empty() {
                let state = app_handle.state::<OpenFileState>();
                if state.frontend_ready.load(Ordering::SeqCst) {
                    let _ = app_handle.emit("open-external-files", paths);
                } else if let Ok(mut guard) = state.pending.lock() {
                    guard.extend(paths);
                }
            }
        }
        #[cfg(not(any(target_os = "macos", target_os = "ios")))]
        {
            let _ = (app_handle, event);
        }
    });
}
