import { useCallback, useEffect, useRef } from 'react';
import {
  BackingTrackEngine,
  generateSyntheticGrooveWav,
} from '@/audio/backingTrackEngine';
import {
  deleteBackingTrackForTab,
  getBackingTrackForTab,
  saveBackingTrack,
  updateBackingTrackMeta,
} from '@/db/libraryDb';
import { translations } from '@/i18n/translations';
import { useStudioStore } from '@/store/useStudioStore';
import type { StoredBackingTrack } from '@/types/tab';

export interface BackingTrackController {
  importAudioFile: (file: File) => Promise<void>;
  generateDemoTrack: () => Promise<void>;
  removeBackingTrack: () => Promise<void>;
  updateBackingParams: (
    patch: Partial<{
      offsetMs: number;
      syncRatio: number;
      pitchSemitones: number;
      volume: number;
      enabled: boolean;
    }>
  ) => void;
  toggleBackingOnlyAudio: () => void;
}

export function useBackingTrack(showToast: (msg: string) => void): BackingTrackController {
  const engineRef = useRef<BackingTrackEngine | null>(null);
  const prevMasterVolumeRef = useRef<number>(0.9);
  const lastSyncCheckRef = useRef<number>(0);

  const activeTabId = useStudioStore((s) => s.activeTab.id);
  const isPlaying = useStudioStore((s) => s.isPlaying);
  const currentTimeMs = useStudioStore((s) => s.currentTimeMs);
  const playbackSpeed = useStudioStore((s) => s.playbackSpeed);
  const backingTrack = useStudioStore((s) => s.backingTrack);

  // Create engine once on mount and clean up on unmount
  useEffect(() => {
    const engine = new BackingTrackEngine();
    engineRef.current = engine;
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  // Hydrate persisted backing track whenever activeTabId changes
  useEffect(() => {
    let cancelled = false;
    const engine = engineRef.current;
    const store = useStudioStore.getState();

    engine?.pause();
    engine?.unload();
    store.resetBackingTrack();

    if (activeTabId.startsWith('preview-tex-')) return;

    void (async () => {
      try {
        const saved = await getBackingTrackForTab(activeTabId);
        if (cancelled || !saved || !engineRef.current) return;

        useStudioStore.getState().setBackingTrack({
          isDecoding: true,
          fileName: saved.fileName,
          offsetMs: saved.offsetMs,
          syncRatio: saved.syncRatio,
          pitchSemitones: saved.pitchSemitones,
          volume: saved.volume,
          enabled: saved.enabled,
        });

        const meta = await engineRef.current.loadAudioBufferData(saved.data);
        if (cancelled) return;

        engineRef.current.setConfig({
          offsetMs: saved.offsetMs,
          syncRatio: saved.syncRatio,
          tempoRate: useStudioStore.getState().playbackSpeed,
          pitchSemitones: saved.pitchSemitones,
          volume: saved.volume,
          enabled: saved.enabled,
        });

        useStudioStore.getState().setBackingTrack({
          loaded: true,
          isDecoding: false,
          durationMs: meta.durationMs,
          peaks: meta.peaks,
        });
      } catch {
        if (!cancelled) {
          useStudioStore.getState().resetBackingTrack();
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeTabId]);

  // Sync play/pause transitions with alphaTab playback state
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !backingTrack.loaded) return;

    if (isPlaying) {
      void engine.playAtScoreTime(useStudioStore.getState().currentTimeMs);
    } else {
      engine.pause();
    }
  }, [isPlaying, backingTrack.loaded]);

  // Keep engine synced to alphaTab's clock (handles seeking, A-B loop wrap, section jump)
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !backingTrack.loaded) return;

    if (!isPlaying) {
      engine.seekToScoreTime(currentTimeMs);
      return;
    }

    const now = performance.now();
    if (now - lastSyncCheckRef.current > 120) {
      lastSyncCheckRef.current = now;
      engine.syncToScoreTime(currentTimeMs);
    }
  }, [currentTimeMs, isPlaying, backingTrack.loaded]);

  // Push live DSP parameters whenever speed or backing config changes
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setConfig({
      offsetMs: backingTrack.offsetMs,
      syncRatio: backingTrack.syncRatio,
      tempoRate: playbackSpeed,
      pitchSemitones: backingTrack.pitchSemitones,
      volume: backingTrack.volume,
      enabled: backingTrack.enabled,
    });
    if (backingTrack.loaded && isPlaying) {
      engine.syncToScoreTime(useStudioStore.getState().currentTimeMs);
    }
  }, [
    playbackSpeed,
    backingTrack.offsetMs,
    backingTrack.syncRatio,
    backingTrack.pitchSemitones,
    backingTrack.volume,
    backingTrack.enabled,
    backingTrack.loaded,
    isPlaying,
  ]);

  // Persist parameter adjustments to IndexedDB (debounced)
  useEffect(() => {
    if (!backingTrack.loaded) return;
    const tabId = activeTabId;
    const timer = window.setTimeout(() => {
      void updateBackingTrackMeta(tabId, {
        offsetMs: backingTrack.offsetMs,
        syncRatio: backingTrack.syncRatio,
        pitchSemitones: backingTrack.pitchSemitones,
        volume: backingTrack.volume,
        enabled: backingTrack.enabled,
      }).catch(() => {
        // Ignore IndexedDB errors
      });
    }, 400);

    return () => window.clearTimeout(timer);
  }, [
    activeTabId,
    backingTrack.loaded,
    backingTrack.offsetMs,
    backingTrack.syncRatio,
    backingTrack.pitchSemitones,
    backingTrack.volume,
    backingTrack.enabled,
  ]);

  const loadRawBackingArrayBuffer = useCallback(
    async (fileName: string, mimeType: string, data: ArrayBuffer, customToast?: string) => {
      const engine = engineRef.current;
      if (!engine) return;
      const store = useStudioStore.getState();
      const tabId = store.activeTab.id;

      store.setBackingTrack({
        isDecoding: true,
        fileName,
      });

      try {
        const meta = await engine.loadAudioBufferData(data);

        const record: StoredBackingTrack = {
          tabId,
          fileName,
          mimeType,
          size: data.byteLength,
          data,
          offsetMs: 0,
          syncRatio: 1.0,
          pitchSemitones: 0,
          volume: 0.85,
          enabled: true,
          createdAt: Date.now(),
        };

        await saveBackingTrack(record);

        engine.setConfig({
          offsetMs: 0,
          syncRatio: 1.0,
          tempoRate: useStudioStore.getState().playbackSpeed,
          pitchSemitones: 0,
          volume: 0.85,
          enabled: true,
        });

        useStudioStore.getState().setBackingTrack({
          loaded: true,
          isDecoding: false,
          fileName,
          durationMs: meta.durationMs,
          peaks: meta.peaks,
          offsetMs: 0,
          syncRatio: 1.0,
          pitchSemitones: 0,
          volume: 0.85,
          enabled: true,
        });

        if (useStudioStore.getState().isPlaying) {
          void engine.playAtScoreTime(useStudioStore.getState().currentTimeMs);
        }

        const dict = translations[useStudioStore.getState().locale];
        showToast(customToast ?? dict.toastBackingLoaded(fileName));
      } catch (err) {
        useStudioStore.getState().setBackingTrack({ isDecoding: false });
        showToast(
          err instanceof Error ? `音频解码失败：${err.message}` : '音频解码失败，请尝试 MP3 / WAV 文件'
        );
      }
    },
    [showToast]
  );

  const importAudioFile = useCallback(
    async (file: File) => {
      const data = await file.arrayBuffer();
      await loadRawBackingArrayBuffer(file.name, file.type || 'audio/mpeg', data);
    },
    [loadRawBackingArrayBuffer]
  );

  const generateDemoTrack = useCallback(async () => {
    const store = useStudioStore.getState();
    const isWaltz = store.activeTab.id === 'demo-baroque-em-etude';
    const rootMidi =
      store.activeTab.id === 'demo-sunrise-arpeggio'
        ? 36 // C2
        : store.activeTab.id === 'demo-baroque-em-etude'
          ? 28 // E1
          : 33; // A1

    const wav = generateSyntheticGrooveWav({
      bpm: store.scoreTempo || 100,
      bars: Math.max(4, store.totalBars || 8),
      beatsPerBar: isWaltz ? 3 : 4,
      rootMidi,
    });

    const dict = translations[store.locale];
    await loadRawBackingArrayBuffer(
      `${store.scoreTitle || 'Demo'} (Groove Backing).wav`,
      'audio/wav',
      wav,
      dict.toastBackingDemoReady
    );
  }, [loadRawBackingArrayBuffer]);

  const removeBackingTrack = useCallback(async () => {
    const tabId = useStudioStore.getState().activeTab.id;
    engineRef.current?.pause();
    engineRef.current?.unload();
    await deleteBackingTrackForTab(tabId).catch(() => {});
    useStudioStore.getState().resetBackingTrack();
    const dict = translations[useStudioStore.getState().locale];
    showToast(dict.toastBackingRemoved);
  }, [showToast]);

  const updateBackingParams = useCallback(
    (
      patch: Partial<{
        offsetMs: number;
        syncRatio: number;
        pitchSemitones: number;
        volume: number;
        enabled: boolean;
      }>
    ) => {
      const cur = useStudioStore.getState().backingTrack;
      const next = { ...patch };
      if (next.syncRatio !== undefined) {
        next.syncRatio = Math.max(0.85, Math.min(1.15, Number(next.syncRatio.toFixed(3))));
      }
      if (next.pitchSemitones !== undefined) {
        next.pitchSemitones = Math.max(-6, Math.min(6, Math.round(next.pitchSemitones)));
      }
      if (next.offsetMs !== undefined) {
        next.offsetMs = Math.max(-30000, Math.min(60000, Math.round(next.offsetMs)));
      }
      useStudioStore.getState().setBackingTrack({ ...cur, ...next });
    },
    []
  );

  const toggleBackingOnlyAudio = useCallback(() => {
    const store = useStudioStore.getState();
    const dict = translations[store.locale];
    if (store.masterVolume > 0.02) {
      prevMasterVolumeRef.current = store.masterVolume;
      store.setMasterVolume(0);
      if (!store.backingTrack.enabled) {
        store.setBackingTrack({ enabled: true });
      }
      showToast(dict.toastBackingOnlyMode);
    } else {
      store.setMasterVolume(prevMasterVolumeRef.current || 0.85);
      showToast(dict.toastBackingBlendMode);
    }
  }, [showToast]);

  return {
    importAudioFile,
    generateDemoTrack,
    removeBackingTrack,
    updateBackingParams,
    toggleBackingOnlyAudio,
  };
}
