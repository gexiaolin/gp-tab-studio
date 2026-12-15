import { useCallback, useEffect, useRef, useState } from 'react';
import { AlphaTexModal } from '@/components/AlphaTexModal';
import { FretboardVisualizer } from '@/components/FretboardVisualizer';
import { HeaderBar } from '@/components/HeaderBar';
import { LibrarySidebar } from '@/components/LibrarySidebar';
import { PlayerTransportBar } from '@/components/PlayerTransportBar';
import { ScoreViewport } from '@/components/ScoreViewport';
import { ShortcutsModal } from '@/components/ShortcutsModal';
import { TrackMixerDrawer } from '@/components/TrackMixerDrawer';
import { DEMO_SCORES } from '@/data/demoScores';
import {
  deleteCustomSoundFont,
  deleteLocalTab,
  listCustomSoundFonts,
  listLocalTabs,
  saveCustomSoundFont,
  saveLocalTab,
  toggleTabFavorite,
} from '@/db/libraryDb';
import { useAlphaTab } from '@/hooks/useAlphaTab';
import { useWakeLock } from '@/hooks/useWakeLock';
import { useStudioStore } from '@/store/useStudioStore';
import type { StoredSoundFont, StoredTab } from '@/types/tab';
import { detectTabFormat, stripFileExtension } from '@/utils/music';

export default function App() {
  const scoreContainerRef = useRef<HTMLDivElement | null>(null);
  const scoreScrollRef = useRef<HTMLDivElement | null>(null);

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 3200);
  }, []);

  const controller = useAlphaTab(scoreContainerRef, scoreScrollRef);
  const wakeLock = useWakeLock();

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

  const refreshLocalTabs = useCallback(async () => {
    const tabs = await listLocalTabs();
    useStudioStore.getState().setLocalTabs(tabs);
  }, []);

  const handleImportFiles = useCallback(
    async (files: FileList | File[]) => {
      const fileList = Array.from(files);
      let importedCount = 0;
      let latestTab: StoredTab | null = null;

      for (const file of fileList) {
        const format = detectTabFormat(file.name);
        if (!format) {
          showToast(`暂不支持该格式：${file.name}`);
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
        showToast(
          importedCount === 1
            ? `已导入并打开：${latestTab.title}`
            : `已导入 ${importedCount} 份本地曲谱`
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
      showToast('已从本地谱夹移除');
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
      showToast('已渲染 AlphaTex 曲谱');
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
      showToast(`已保存到本地谱夹：${title}`);
    },
    [refreshLocalTabs, showToast]
  );

  const handleImportSoundFont = useCallback(
    async (file: File) => {
      const lower = file.name.toLowerCase();
      if (!lower.endsWith('.sf2') && !lower.endsWith('.sf3')) {
        showToast('请选择 .sf2 或 .sf3 格式的 SoundFont 音色库');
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
      controller.applySoundFontData(data);
      showToast(`已切换音色库：${sf.name}`);
    },
    [controller, showToast]
  );

  const handleSelectSoundFont = useCallback(
    (id: string) => {
      const store = useStudioStore.getState();
      store.setActiveSoundFontId(id);
      if (id === 'builtin') {
        controller.applySoundFontData(null);
        showToast('已切回默认 Sonivox GM 音色库');
        return;
      }
      const target = store.customSoundFonts.find((sf) => sf.id === id);
      if (target) {
        controller.applySoundFontData(target.data);
        showToast(`已切换音色库：${target.name}`);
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
        controller.applySoundFontData(null);
      }
      showToast('已删除自定义音色库');
    },
    [controller, showToast]
  );

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0d1017] text-zinc-100">
      {/* Top Studio Header */}
      <HeaderBar
        onImportFiles={handleImportFiles}
        wakeLockSupported={wakeLock.supported}
        wakeLockActive={wakeLock.active}
        onToggleWakeLock={() => void wakeLock.toggle()}
      />

      {/* Middle 3-Column Studio Workspace */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <LibrarySidebar
          onImportFiles={handleImportFiles}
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
        />
      </div>

      {/* Bottom Transport & Practice Control Bar */}
      <PlayerTransportBar
        onPlayPause={controller.playPause}
        onStop={controller.stop}
        onSeekTime={controller.seekToTime}
      />

      {/* Modals */}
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
