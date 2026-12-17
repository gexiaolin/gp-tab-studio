import { useCallback, useEffect, useRef, useState } from 'react';
import { AlphaTexModal } from '@/components/AlphaTexModal';
import { BackingTrackPanel } from '@/components/BackingTrackPanel';
import { CapoHelperModal } from '@/components/CapoHelperModal';
import { FretboardVisualizer } from '@/components/FretboardVisualizer';
import { HeaderBar } from '@/components/HeaderBar';
import { LibrarySidebar } from '@/components/LibrarySidebar';
import { MidiControlModal } from '@/components/MidiControlModal';
import { PedalboardModal } from '@/components/PedalboardModal';
import { PlayerTransportBar } from '@/components/PlayerTransportBar';
import { PracticeStatsModal } from '@/components/PracticeStatsModal';
import { ScoreViewport } from '@/components/ScoreViewport';
import { ShortcutsModal } from '@/components/ShortcutsModal';
import { TrackMixerDrawer } from '@/components/TrackMixerDrawer';
import { TranscribeModal } from '@/components/TranscribeModal';
import { TunerModal } from '@/components/TunerModal';
import { WaitModePanel } from '@/components/WaitModePanel';
import {
  downloadSf2Blob,
  generateRustGuitarSf2,
  loadSavedRustSf2Params,
  RUST_SOUNDFONT_PROFILES,
  saveRustSf2Params,
  type RustSoundFontParams,
} from '@/audio/rustSoundFontGenerator';
import { DEMO_SCORES } from '@/data/demoScores';
import {
  deleteCustomSoundFont,
  deleteLocalTab,
  deletePracticeBookmark,
  listBookmarksForTab,
  listCustomSoundFonts,
  listLocalTabs,
  saveCustomSoundFont,
  saveLocalTab,
  savePracticeBookmark,
  toggleTabFavorite,
} from '@/db/libraryDb';
import { useAlphaTab } from '@/hooks/useAlphaTab';
import { useBackingTrack } from '@/hooks/useBackingTrack';
import { useGuitarAmp } from '@/hooks/useGuitarAmp';
import { useMidiFootswitch } from '@/hooks/useMidiFootswitch';
import { usePracticeTracker } from '@/hooks/usePracticeTracker';
import { useWakeLock } from '@/hooks/useWakeLock';
import { translations } from '@/i18n/translations';
import { useStudioStore } from '@/store/useStudioStore';
import type {
  PracticeBookmark,
  SectionMarker,
  StoredSoundFont,
  StoredTab,
} from '@/types/tab';
import { detectTabFormat, formatFileSize, stripFileExtension } from '@/utils/music';
import {
  isTauriDesktop,
  nativePayloadToStoredTab,
  pickNativeTabFilePaths,
  pickNativeTabFolder,
  readNativeTabFile,
  scanNativeTabFolder,
  subscribeExternalFileOpens,
  type ScannedTabEntry,
} from '@/utils/tauriBridge';

const DESKTOP_FOLDER_STORAGE_KEY = 'gp-tab-studio:desktop-folder';
const ACTIVE_SF2_MODE_KEY = 'gp-tab-studio:active-sf2-mode';

export default function App() {
  const scoreContainerRef = useRef<HTMLDivElement | null>(null);
  const scoreScrollRef = useRef<HTMLDivElement | null>(null);

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [desktopFolderPath, setDesktopFolderPath] = useState<string | null>(() => {
    if (!isTauriDesktop()) return null;
    try {
      return window.localStorage.getItem(DESKTOP_FOLDER_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [desktopFolderFiles, setDesktopFolderFiles] = useState<ScannedTabEntry[]>([]);
  const [isScanningFolder, setIsScanningFolder] = useState(false);

  const [rustSf2Params, setRustSf2Params] = useState<RustSoundFontParams>(loadSavedRustSf2Params);
  const [isGeneratingRustSf2, setIsGeneratingRustSf2] = useState(false);
  const [rustSf2Meta, setRustSf2Meta] = useState<{ size: number; elapsedMs: number } | null>(null);
  const rustAutoAppliedRef = useRef(false);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 3200);
  }, []);

  const handlePrefsRestored = useCallback(
    (speedPercent: number) => {
      const dict = translations[useStudioStore.getState().locale];
      showToast(dict.toastRestoredPrefs(speedPercent));
    },
    [showToast]
  );

  const controller = useAlphaTab(scoreContainerRef, scoreScrollRef, {
    onPrefsRestored: handlePrefsRestored,
  });
  const backingController = useBackingTrack(showToast, controller.getActiveScore);
  const amp = useGuitarAmp();
  const midi = useMidiFootswitch({
    playPause: controller.playPause,
    stop: controller.stop,
    toggleLoop: () => {
      const s = useStudioStore.getState();
      s.setIsLooping(!s.isLooping);
    },
    speedDown: () => {
      const s = useStudioStore.getState();
      s.setPlaybackSpeed(s.playbackSpeed - 0.05);
    },
    speedUp: () => {
      const s = useStudioStore.getState();
      s.setPlaybackSpeed(s.playbackSpeed + 0.05);
    },
    toggleMetronome: () => {
      const s = useStudioStore.getState();
      s.setMetronomeVolume(s.metronomeVolume > 0 ? 0 : 1);
    },
    waitModeNext: () => {
      window.dispatchEvent(new CustomEvent('gp-tab-studio:wait-mode-next'));
    },
    togglePedalboard: () => {
      useStudioStore.getState().togglePedalboardModal();
    },
  });
  const wakeLock = useWakeLock();
  usePracticeTracker();

  const refreshLocalTabs = useCallback(async () => {
    const tabs = await listLocalTabs();
    useStudioStore.getState().setLocalTabs(tabs);
  }, []);

  // Hydrate local IndexedDB tabs & SoundFonts on mount
  useEffect(() => {
    void (async () => {
      try {
        const [tabs, soundfonts] = await Promise.all([
          listLocalTabs(),
          listCustomSoundFonts(),
        ]);
        const store = useStudioStore.getState();
        store.setLocalTabs(tabs);
        store.setCustomSoundFonts(soundfonts);
      } catch {
        // IndexedDB may be unavailable in restricted private browsing modes
      }
    })();
  }, []);

  // Desktop: auto-scan saved local tab folder on startup
  const loadDesktopFolder = useCallback(
    async (folderPath: string, silent = false) => {
      if (!isTauriDesktop()) return;
      setIsScanningFolder(true);
      try {
        const entries = await scanNativeTabFolder(folderPath);
        setDesktopFolderPath(folderPath);
        setDesktopFolderFiles(entries);
        try {
          window.localStorage.setItem(DESKTOP_FOLDER_STORAGE_KEY, folderPath);
        } catch {
          // Ignore storage quota errors
        }
        if (!silent) {
          showToast(`已扫描目录，发现 ${entries.length} 份曲谱`);
        }
      } catch (err) {
        if (!silent) {
          showToast(err instanceof Error ? err.message : '扫描目录失败');
        }
      } finally {
        setIsScanningFolder(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (isTauriDesktop() && desktopFolderPath) {
      void loadDesktopFolder(desktopFolderPath, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Import native file paths (from OS file picker or Finder/Explorer double-click)
  const handleImportNativePaths = useCallback(
    async (paths: string[]) => {
      let importedCount = 0;
      let latestTab: StoredTab | null = null;

      for (const filePath of paths) {
        try {
          const payload = await readNativeTabFile(filePath);
          const tab = nativePayloadToStoredTab(payload);
          if (!tab) {
            showToast(`暂不支持该格式：${payload.fileName}`);
            continue;
          }
          await saveLocalTab(tab);
          latestTab = tab;
          importedCount += 1;
        } catch (err) {
          showToast(err instanceof Error ? err.message : `读取文件失败：${filePath}`);
        }
      }

      if (importedCount > 0 && latestTab) {
        await refreshLocalTabs();
        useStudioStore.getState().setActiveTab(latestTab);
        showToast(
          importedCount === 1
            ? `已打开本地曲谱：${latestTab.title}`
            : `已导入 ${importedCount} 份本地曲谱`
        );
      }
    },
    [refreshLocalTabs, showToast]
  );

  // Desktop: listen for macOS Finder double-click / CLI open-file events
  useEffect(() => {
    if (!isTauriDesktop()) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;

    void subscribeExternalFileOpens((paths) => {
      if (!cancelled && paths.length > 0) {
        void handleImportNativePaths(paths);
      }
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlisten = fn;
      }
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [handleImportNativePaths]);

  const handleOpenNativeFiles = useCallback(async () => {
    if (!isTauriDesktop()) return;
    try {
      const paths = await pickNativeTabFilePaths();
      if (paths.length > 0) {
        await handleImportNativePaths(paths);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '打开文件对话框失败');
    }
  }, [handleImportNativePaths, showToast]);

  const handlePickDesktopFolder = useCallback(async () => {
    if (!isTauriDesktop()) return;
    try {
      const folder = await pickNativeTabFolder();
      if (folder) {
        await loadDesktopFolder(folder);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '选择文件夹失败');
    }
  }, [loadDesktopFolder, showToast]);

  const handleRefreshDesktopFolder = useCallback(async () => {
    if (desktopFolderPath) {
      await loadDesktopFolder(desktopFolderPath);
    }
  }, [desktopFolderPath, loadDesktopFolder]);

  const handleClearDesktopFolder = useCallback(() => {
    setDesktopFolderPath(null);
    setDesktopFolderFiles([]);
    try {
      window.localStorage.removeItem(DESKTOP_FOLDER_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    showToast('已解除本地目录关联');
  }, [showToast]);

  const handleOpenDiskTab = useCallback(
    async (entry: ScannedTabEntry) => {
      try {
        const payload = await readNativeTabFile(entry.path);
        const tab = nativePayloadToStoredTab(payload, { ephemeral: true });
        if (!tab) {
          showToast(`暂不支持该格式：${entry.fileName}`);
          return;
        }
        const store = useStudioStore.getState();
        store.setActiveTab(tab);
        if (window.innerWidth < 1024 && store.showLibrary) {
          store.toggleLibrary();
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : `打开失败：${entry.fileName}`);
      }
    },
    [showToast]
  );

  // Section Markers & Practice Bookmarks Handlers
  const handleJumpToSection = useCallback(
    (section: SectionMarker) => {
      controller.seekToTick(section.startTick);
      useStudioStore.getState().setCurrentBarIndex(Math.max(0, section.startBar - 1));
    },
    [controller]
  );

  const handleLoopSection = useCallback(
    (section: SectionMarker) => {
      controller.setPlaybackRange(section.startTick, section.endTick, { enableLoop: true });
      const dict = translations[useStudioStore.getState().locale];
      showToast(dict.toastSectionLoop(section.text));
    },
    [controller, showToast]
  );

  const handleSaveBookmark = useCallback(
    async (name: string) => {
      const store = useStudioStore.getState();
      const {
        activeTab,
        selectionStartTick,
        selectionEndTick,
        selectionStartBar,
        selectionEndBar,
        playbackSpeed,
      } = store;

      if (
        selectionStartTick === null ||
        selectionEndTick === null ||
        selectionStartBar === null ||
        selectionEndBar === null
      ) {
        return;
      }

      const bm: PracticeBookmark = {
        id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        tabId: activeTab.id,
        name,
        startTick: selectionStartTick,
        endTick: selectionEndTick,
        startBar: selectionStartBar,
        endBar: selectionEndBar,
        speed: playbackSpeed,
        createdAt: Date.now(),
      };

      await savePracticeBookmark(bm);
      const updated = await listBookmarksForTab(activeTab.id);
      useStudioStore.getState().setBookmarks(updated);
      const dict = translations[useStudioStore.getState().locale];
      showToast(dict.toastSavedBookmark(name));
    },
    [showToast]
  );

  const handleApplyBookmark = useCallback(
    (bm: PracticeBookmark) => {
      controller.setPlaybackRange(bm.startTick, bm.endTick, {
        enableLoop: true,
        speed: bm.speed,
      });
      const dict = translations[useStudioStore.getState().locale];
      showToast(dict.toastLoadedBookmark(bm.name, Math.round(bm.speed * 100)));
    },
    [controller, showToast]
  );

  const handleDeleteBookmark = useCallback(
    async (id: string) => {
      await deletePracticeBookmark(id);
      const tabId = useStudioStore.getState().activeTab.id;
      const updated = await listBookmarksForTab(tabId);
      useStudioStore.getState().setBookmarks(updated);
      const dict = translations[useStudioStore.getState().locale];
      showToast(dict.toastDeletedBookmark);
    },
    [showToast]
  );

  const handleImportFiles = useCallback(
    async (files: FileList | File[]) => {
      const fileList = Array.from(files);
      let importedCount = 0;
      let latestTab: StoredTab | null = null;

      for (const file of fileList) {
        const format = detectTabFormat(file.name);
        if (!format) {
          const isZh = useStudioStore.getState().locale === 'zh';
          showToast(
            isZh ? `暂不支持该格式：${file.name}` : `Unsupported file format: ${file.name}`
          );
          continue;
        }

        const now = Date.now() + importedCount;
        const id = `local-${now}-${Math.random().toString(36).slice(2, 8)}`;

        const tab: StoredTab = {
          id,
          title: stripFileExtension(file.name),
          artist: '本地曲谱',
          fileName: file.name,
          format,
          favorite: false,
          createdAt: now,
          lastOpenedAt: now,
        };

        if (format === 'tex') {
          tab.tex = await file.text();
        } else {
          tab.data = await file.arrayBuffer();
        }

        await saveLocalTab(tab);
        latestTab = tab;
        importedCount += 1;
      }

      if (importedCount > 0 && latestTab) {
        await refreshLocalTabs();
        useStudioStore.getState().setActiveTab(latestTab);
        const isZh = useStudioStore.getState().locale === 'zh';
        showToast(
          importedCount === 1
            ? isZh
              ? `已导入并打开：${latestTab.title}`
              : `Imported & opened: ${latestTab.title}`
            : isZh
              ? `已导入 ${importedCount} 份本地曲谱`
              : `Imported ${importedCount} local tabs`
        );
      }
    },
    [refreshLocalTabs, showToast]
  );

  const handleSelectTab = useCallback((tab: StoredTab) => {
    const store = useStudioStore.getState();
    store.setActiveTab({
      ...tab,
      lastOpenedAt: Date.now(),
    });
    if (window.innerWidth < 1024 && store.showLibrary) {
      store.toggleLibrary();
    }
  }, []);

  const handleToggleFavorite = useCallback(
    async (id: string) => {
      await toggleTabFavorite(id);
      await refreshLocalTabs();
    },
    [refreshLocalTabs]
  );

  const handleDeleteTab = useCallback(
    async (id: string) => {
      await deleteLocalTab(id);
      const store = useStudioStore.getState();
      await refreshLocalTabs();
      if (store.activeTab.id === id) {
        const remaining = useStudioStore.getState().localTabs;
        store.setActiveTab(remaining[0] ?? DEMO_SCORES[0]);
      }
      const isZh = useStudioStore.getState().locale === 'zh';
      showToast(isZh ? '已从本地谱夹移除' : 'Removed from local library');
    },
    [refreshLocalTabs, showToast]
  );

  const handlePreviewTex = useCallback(
    (title: string, tex: string) => {
      const previewTab: StoredTab = {
        id: `preview-tex-${Date.now()}`,
        title,
        artist: 'AlphaTex 实时预览',
        fileName: `${title}.tex`,
        format: 'tex',
        tex,
        favorite: false,
        isDemo: true,
        createdAt: Date.now(),
        lastOpenedAt: Date.now(),
      };
      useStudioStore.getState().setActiveTab(previewTab);
      const isZh = useStudioStore.getState().locale === 'zh';
      showToast(isZh ? '已渲染 AlphaTex 曲谱' : 'Rendered AlphaTex score');
    },
    [showToast]
  );

  const handleSaveTexToLibrary = useCallback(
    async (title: string, tex: string) => {
      const now = Date.now();
      const newTab: StoredTab = {
        id: `local-tex-${now}-${Math.random().toString(36).slice(2, 7)}`,
        title,
        artist: 'AlphaTex 自制谱',
        fileName: `${title}.tex`,
        format: 'tex',
        tex,
        favorite: false,
        createdAt: now,
        lastOpenedAt: now,
      };
      await saveLocalTab(newTab);
      await refreshLocalTabs();
      useStudioStore.getState().setActiveTab(newTab);
      const isZh = useStudioStore.getState().locale === 'zh';
      showToast(isZh ? `已保存到本地谱夹：${title}` : `Saved to library: ${title}`);
    },
    [refreshLocalTabs, showToast]
  );

  const handleImportSoundFont = useCallback(
    async (file: File) => {
      const lower = file.name.toLowerCase();
      const isZh = useStudioStore.getState().locale === 'zh';
      if (!lower.endsWith('.sf2') && !lower.endsWith('.sf3')) {
        showToast(
          isZh
            ? '请选择 .sf2 或 .sf3 格式的 SoundFont 音色库'
            : 'Please choose a .sf2 or .sf3 SoundFont file'
        );
        return;
      }

      const data = await file.arrayBuffer();
      const sf: StoredSoundFont = {
        id: `sf-${Date.now()}`,
        name: stripFileExtension(file.name),
        fileName: file.name,
        size: file.size,
        data,
        createdAt: Date.now(),
      };
      await saveCustomSoundFont(sf);
      const list = await listCustomSoundFonts();
      const store = useStudioStore.getState();
      store.setCustomSoundFonts(list);
      store.setActiveSoundFontId(sf.id);
      try {
        window.localStorage.setItem(ACTIVE_SF2_MODE_KEY, sf.id);
      } catch {
        // Ignore storage errors
      }
      await controller.applySoundFontData(data, { layerOnBuiltin: sf.layerOnBuiltin });
      showToast(isZh ? `已切换音色库：${sf.name}` : `Switched SoundFont: ${sf.name}`);
    },
    [controller, showToast]
  );

  const handleApplyRustSoundFont = useCallback(
    async (params: RustSoundFontParams, silent = false) => {
      setRustSf2Params(params);
      saveRustSf2Params(params);
      setIsGeneratingRustSf2(true);
      try {
        const res = await generateRustGuitarSf2(params);
        setRustSf2Meta({ size: res.size, elapsedMs: res.elapsedMs });
        await controller.applySoundFontData(res.sf2, { layerOnBuiltin: true });
        useStudioStore.getState().setActiveSoundFontId('rust-physical');
        try {
          window.localStorage.setItem(ACTIVE_SF2_MODE_KEY, 'rust-physical');
        } catch {
          // Ignore storage errors
        }
        if (!silent) {
          const isZh = useStudioStore.getState().locale === 'zh';
          const prof = RUST_SOUNDFONT_PROFILES.find((p) => p.id === params.styleId);
          const styleLabel = prof ? (isZh ? prof.nameZh : prof.nameEn) : params.styleId;
          showToast(
            isZh
              ? `⚡ Rust 物理建模「${styleLabel}」吉他音色已就绪（${formatFileSize(res.size)} · ${res.elapsedMs}ms）`
              : `⚡ Rust Physical "${styleLabel}" SoundFont ready (${formatFileSize(res.size)} · ${res.elapsedMs}ms)`
          );
        }
      } catch (err) {
        if (!silent) {
          const isZh = useStudioStore.getState().locale === 'zh';
          showToast(
            err instanceof Error
              ? err.message
              : isZh
                ? 'Rust 音色库合成失败'
                : 'Rust SoundFont synthesis failed'
          );
        }
      } finally {
        setIsGeneratingRustSf2(false);
      }
    },
    [controller, showToast]
  );

  const handleExportRustSoundFont = useCallback(
    async (params: RustSoundFontParams) => {
      setIsGeneratingRustSf2(true);
      try {
        const res = await generateRustGuitarSf2(params);
        setRustSf2Meta({ size: res.size, elapsedMs: res.elapsedMs });
        const fileName = `gp-studio-rust-${params.styleId}.sf2`;
        downloadSf2Blob(res.sf2, fileName);
        const isZh = useStudioStore.getState().locale === 'zh';
        showToast(
          isZh
            ? `已导出标准 SF2 音色库：${fileName}（${formatFileSize(res.size)}）`
            : `Exported standard SF2 SoundFont: ${fileName} (${formatFileSize(res.size)})`
        );
      } catch (err) {
        const isZh = useStudioStore.getState().locale === 'zh';
        showToast(
          err instanceof Error
            ? err.message
            : isZh
              ? '导出 .sf2 失败'
              : 'Failed to export .sf2'
        );
      } finally {
        setIsGeneratingRustSf2(false);
      }
    },
    [showToast]
  );

  // Restore Rust Physical Guitar SoundFont automatically once alphaTab player is ready if previously active
  const playerReady = useStudioStore((s) => s.playerReady);
  useEffect(() => {
    if (!playerReady || rustAutoAppliedRef.current) return;
    rustAutoAppliedRef.current = true;
    try {
      const savedMode = window.localStorage.getItem(ACTIVE_SF2_MODE_KEY);
      if (savedMode === 'rust-physical') {
        void handleApplyRustSoundFont(loadSavedRustSf2Params(), true);
      }
    } catch {
      // Ignore storage errors
    }
  }, [playerReady, handleApplyRustSoundFont]);

  const handleSelectSoundFont = useCallback(
    (id: string) => {
      const store = useStudioStore.getState();
      const isZh = store.locale === 'zh';
      store.setActiveSoundFontId(id);
      try {
        window.localStorage.setItem(ACTIVE_SF2_MODE_KEY, id);
      } catch {
        // Ignore storage errors
      }
      if (id === 'builtin') {
        void controller.applySoundFontData(null);
        showToast(isZh ? '已切回默认 Sonivox GM 音色库' : 'Switched back to Sonivox GM');
        return;
      }
      const target = store.customSoundFonts.find((sf) => sf.id === id);
      if (target) {
        void controller.applySoundFontData(target.data, { layerOnBuiltin: target.layerOnBuiltin });
        showToast(isZh ? `已切换音色库：${target.name}` : `Switched SoundFont: ${target.name}`);
      }
    },
    [controller, showToast]
  );

  const handleDeleteSoundFont = useCallback(
    async (id: string) => {
      await deleteCustomSoundFont(id);
      const list = await listCustomSoundFonts();
      const store = useStudioStore.getState();
      store.setCustomSoundFonts(list);
      if (store.activeSoundFontId === id) {
        store.setActiveSoundFontId('builtin');
        try {
          window.localStorage.setItem(ACTIVE_SF2_MODE_KEY, 'builtin');
        } catch {
          // Ignore storage errors
        }
        void controller.applySoundFontData(null);
      }
      const isZh = store.locale === 'zh';
      showToast(isZh ? '已删除自定义音色库' : 'Deleted custom SoundFont');
    },
    [controller, showToast]
  );

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0d1017] text-zinc-100">
      {/* Top Studio Header */}
      <HeaderBar
        onImportFiles={handleImportFiles}
        onOpenNativeFiles={handleOpenNativeFiles}
        wakeLockSupported={wakeLock.supported}
        wakeLockActive={wakeLock.active}
        onToggleWakeLock={() => void wakeLock.toggle()}
        onToggleBackingHeader={backingController.toggleBackingFromHeader}
        ampActive={amp.liveInputActive || amp.testRiffActive}
        midiConnected={midi.connected}
      />

      {/* Middle 3-Column Studio Workspace */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <LibrarySidebar
          onImportFiles={handleImportFiles}
          onOpenNativeFiles={handleOpenNativeFiles}
          desktopFolderPath={desktopFolderPath}
          desktopFolderFiles={desktopFolderFiles}
          isScanningFolder={isScanningFolder}
          onPickDesktopFolder={handlePickDesktopFolder}
          onRefreshDesktopFolder={handleRefreshDesktopFolder}
          onClearDesktopFolder={handleClearDesktopFolder}
          onOpenDiskTab={handleOpenDiskTab}
          onSelectTab={handleSelectTab}
          onToggleFavorite={handleToggleFavorite}
          onDeleteTab={handleDeleteTab}
        />

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <ScoreViewport
            containerRef={scoreContainerRef}
            scrollElementRef={scoreScrollRef}
            onImportFiles={handleImportFiles}
            onClearSelectionRange={controller.clearSelectionRange}
            onPrintScore={controller.printScore}
            onDownloadMidi={controller.downloadMidi}
            onSelectTrack={controller.selectSingleTrack}
            onJumpToSection={handleJumpToSection}
            onLoopSection={handleLoopSection}
            onSaveBookmark={handleSaveBookmark}
            onApplyBookmark={handleApplyBookmark}
            onDeleteBookmark={handleDeleteBookmark}
          />
          <BackingTrackPanel
            onImportAudioFile={backingController.importAudioFile}
            onGenerateDemoTrack={backingController.generateDemoTrack}
            onRemoveBackingTrack={backingController.removeBackingTrack}
            onUpdateBackingParams={backingController.updateBackingParams}
            onToggleBackingOnlyAudio={backingController.toggleBackingOnlyAudio}
            onSeekScoreTime={controller.seekToTime}
          />
          <WaitModePanel
            onFocusTick={controller.seekToTick}
            onPlayTargetBeat={controller.playBeatAtTick}
            onPauseScorePlayback={() => {
              if (useStudioStore.getState().isPlaying) {
                controller.playPause();
              }
            }}
          />
          <FretboardVisualizer />
        </div>

        <TrackMixerDrawer
          onToggleTrackSelection={controller.toggleTrackSelection}
          onSetTrackMute={controller.setTrackMute}
          onSetTrackSolo={controller.setTrackSolo}
          onSetTrackVolume={controller.setTrackVolume}
          onSetTrackTranspose={controller.setTrackTranspose}
          onImportSoundFont={handleImportSoundFont}
          onSelectSoundFont={handleSelectSoundFont}
          onDeleteSoundFont={handleDeleteSoundFont}
          rustSf2Params={rustSf2Params}
          onChangeRustSf2Params={setRustSf2Params}
          isGeneratingRustSf2={isGeneratingRustSf2}
          rustSf2Meta={rustSf2Meta}
          onApplyRustSoundFont={handleApplyRustSoundFont}
          onExportRustSoundFont={handleExportRustSoundFont}
        />
      </div>

      {/* Bottom Transport & Practice Control Bar */}
      <PlayerTransportBar
        onPlayPause={controller.playPause}
        onStop={controller.stop}
        onSeekTime={controller.seekToTime}
      />

      {/* Modals */}
      <PedalboardModal amp={amp} />
      <MidiControlModal midi={midi} />
      <TunerModal />
      <TranscribeModal
        onPreviewTex={handlePreviewTex}
        onSaveTexToLibrary={handleSaveTexToLibrary}
      />
      <CapoHelperModal />
      <PracticeStatsModal />
      <AlphaTexModal
        onPreviewTex={handlePreviewTex}
        onSaveTexToLibrary={handleSaveTexToLibrary}
      />
      <ShortcutsModal />

      {/* Subtle Floating Toast */}
      {toast && (
        <div className="pointer-events-none fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-full border border-amber-500/40 bg-[#171c29]/95 px-4 py-2 text-xs font-medium text-amber-200 shadow-2xl backdrop-blur-md">
          {toast}
        </div>
      )}
    </div>
  );
}
