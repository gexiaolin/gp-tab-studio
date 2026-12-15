import type { StoredTab } from '@/types/tab';
import { detectTabFormat, stripFileExtension } from '@/utils/music';

export interface NativeTabFilePayload {
  path: string;
  fileName: string;
  bytes: number[];
}

export interface ScannedTabEntry {
  path: string;
  fileName: string;
  relativePath: string;
  size: number;
}

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function nativePayloadToStoredTab(
  payload: NativeTabFilePayload,
  options?: { ephemeral?: boolean }
): StoredTab | null {
  const format = detectTabFormat(payload.fileName);
  if (!format) return null;

  const uint8 = new Uint8Array(payload.bytes);
  const now = Date.now();
  const tab: StoredTab = {
    id: options?.ephemeral
      ? `disk:${payload.path}`
      : `local-${now}-${Math.random().toString(36).slice(2, 8)}`,
    title: stripFileExtension(payload.fileName),
    artist: options?.ephemeral ? '本地磁盘曲谱' : '本地曲谱',
    fileName: payload.fileName,
    format,
    favorite: false,
    isDemo: options?.ephemeral,
    createdAt: now,
    lastOpenedAt: now,
  };

  if (format === 'tex') {
    tab.tex = new TextDecoder('utf-8').decode(uint8);
  } else {
    tab.data = uint8.buffer.slice(uint8.byteOffset, uint8.byteOffset + uint8.byteLength);
  }

  return tab;
}

export async function readNativeTabFile(path: string): Promise<NativeTabFilePayload> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<NativeTabFilePayload>('read_tab_file', { path });
}

export async function scanNativeTabFolder(dirPath: string): Promise<ScannedTabEntry[]> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<ScannedTabEntry[]>('scan_tab_folder', { dirPath });
}

export async function pickNativeTabFilePaths(): Promise<string[]> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const selected = await open({
    title: '选择本地吉他谱文件',
    multiple: true,
    filters: [
      {
        name: 'Guitar Pro / AlphaTex / MusicXML',
        extensions: ['gp', 'gp3', 'gp4', 'gp5', 'gpx', 'tex', 'alphatex', 'xml', 'musicxml', 'mxl'],
      },
    ],
  });

  if (!selected) return [];
  return Array.isArray(selected) ? selected : [selected];
}

export async function pickNativeTabFolder(): Promise<string | null> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const selected = await open({
    title: '选择本地曲谱文件夹',
    directory: true,
    multiple: false,
  });

  if (!selected || Array.isArray(selected)) return null;
  return selected;
}

export async function subscribeExternalFileOpens(
  onPaths: (paths: string[]) => void
): Promise<() => void> {
  if (!isTauriDesktop()) return () => {};

  const [{ invoke }, { listen }] = await Promise.all([
    import('@tauri-apps/api/core'),
    import('@tauri-apps/api/event'),
  ]);

  const unlisten = await listen<string[]>('open-external-files', (event) => {
    if (Array.isArray(event.payload) && event.payload.length > 0) {
      onPaths(event.payload);
    }
  });

  // Drain any files passed via CLI args or macOS Finder double-click before mount
  try {
    const pending = await invoke<string[]>('take_pending_open_files');
    if (Array.isArray(pending) && pending.length > 0) {
      onPaths(pending);
    }
  } catch {
    // Ignore if invoked outside Tauri
  }

  return unlisten;
}
