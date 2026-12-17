import { useCallback, useEffect, useRef } from 'react';
import type { model } from '@coderline/alphatab';
import { BackingTrackEngine } from '@/audio/backingTrackEngine';
import { fetchDspWasmBytes } from '@/audio/dspWasmLoader';
import {
  buildFallbackBlueprint,
  extractAccompanimentBlueprint,
  renderSmartAccompanimentWav,
  type ResolvedBackingStyle,
  type ScoreAccompanimentBlueprint,
} from '@/audio/smartBackingGenerator';
import {
  deleteBackingTrackForTab,
  getBackingTrackForTab,
  saveBackingTrack,
  updateBackingTrackMeta,
} from '@/db/libraryDb';
import { translations } from '@/i18n/translations';
import { useStudioStore } from '@/store/useStudioStore';
import type { BackingStyleId, StoredBackingTrack } from '@/types/tab';

export interface BackingTrackController {
  importAudioFile: (file: File) => Promise<void>;
  generateDemoTrack: (style?: BackingStyleId) => Promise<void>;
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
  toggleBackingFromHeader: () => void;
}

const STYLE_LABELS: Record<ResolvedBackingStyle, { zh: string; en: string }> = {
  'ballad-cajon': { zh: '抒情箱鼓', en: 'Ballad Cajon' },
  'folk-rimshot': { zh: '民谣轻鼓', en: 'Folk Rimshot' },
  'pop-rock': { zh: '流行摇滚', en: 'Pop Rock' },
  'ambient-strings': { zh: '纯贝斯弦乐', en: 'Bass & Strings' },
};

export function useBackingTrack(
  showToast: (msg: string) => void,
  getActiveScore: () => model.Score | null
): BackingTrackController {
  const engineRef = useRef<BackingTrackEngine | null>(null);
  const synthWorkerRef = useRef<Worker | null>(null);
  const workerReqIdRef = useRef<number>(0);
  const prevMasterVolumeRef = useRef<number>(0.9);
  const lastSyncCheckRef = useRef<number>(0);
  const lastOffsetRef = useRef<number>(0);
  const lastSyncRatioRef = useRef<number>(1.0);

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
      synthWorkerRef.current?.terminate();
      synthWorkerRef.current = null;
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
          dspEngine: meta.dspEngine,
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
    // PLL soft-lock inside Rust WASM smoothly tracks subtle drift without resetting audio
    if (now - lastSyncCheckRef.current > 220) {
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

    const timingChanged =
      backingTrack.offsetMs !== lastOffsetRef.current ||
      backingTrack.syncRatio !== lastSyncRatioRef.current;
    lastOffsetRef.current = backingTrack.offsetMs;
    lastSyncRatioRef.current = backingTrack.syncRatio;

    if (backingTrack.loaded && isPlaying && timingChanged) {
      engine.seekToScoreTime(useStudioStore.getState().currentTimeMs);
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
    async (
      fileName: string,
      mimeType: string,
      data: ArrayBuffer,
      customToast?: string,
      generatedStyle: BackingStyleId | null = null
    ) => {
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
          volume: 0.72,
          enabled: true,
          createdAt: Date.now(),
        };

        await saveBackingTrack(record);

        engine.setConfig({
          offsetMs: 0,
          syncRatio: 1.0,
          tempoRate: useStudioStore.getState().playbackSpeed,
          pitchSemitones: 0,
          volume: 0.72,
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
          volume: 0.72,
          enabled: true,
          generatedStyle,
          dspEngine: meta.dspEngine,
        });

        if (useStudioStore.getState().isPlaying) {
          void engine.playAtScoreTime(useStudioStore.getState().currentTimeMs);
        }

        const dict = translations[useStudioStore.getState().locale];
        showToast(customToast ?? dict.toastBackingLoaded(fileName));
      } catch (err) {
        useStudioStore.getState().setBackingTrack({ isDecoding: false });
        const isZh = useStudioStore.getState().locale === 'zh';
        showToast(
          err instanceof Error
            ? isZh
              ? `音频解码失败：${err.message}`
              : `Audio decode failed: ${err.message}`
            : isZh
              ? '音频解码失败，请尝试 MP3 / WAV 文件'
              : 'Audio decode failed. Try an MP3 or WAV file.'
        );
      }
    },
    [showToast]
  );

  const importAudioFile = useCallback(
    async (file: File) => {
      const data = await file.arrayBuffer();
      await loadRawBackingArrayBuffer(file.name, file.type || 'audio/mpeg', data, undefined, null);
    },
    [loadRawBackingArrayBuffer]
  );

  const renderBackingOffMainThread = useCallback(
    async (
      blueprint: ScoreAccompanimentBlueprint,
      requestedStyle: BackingStyleId
    ): Promise<{ wav: ArrayBuffer; resolvedStyle: ResolvedBackingStyle }> => {
      if (typeof Worker === 'undefined') {
        return renderSmartAccompanimentWav(blueprint, requestedStyle);
      }
      try {
        if (!synthWorkerRef.current) {
          synthWorkerRef.current = new Worker(
            new URL('../audio/smartBackingWorker.ts', import.meta.url),
            { type: 'module' }
          );
        }
        const worker = synthWorkerRef.current;
        const reqId = ++workerReqIdRef.current;
        const wasmBytes = await fetchDspWasmBytes();

        return await new Promise((resolve, reject) => {
          const onMsg = (
            evt: MessageEvent<{
              id: number;
              wav?: ArrayBuffer;
              resolvedStyle?: ResolvedBackingStyle;
              error?: string;
            }>
          ) => {
            if (evt.data?.id !== reqId) return;
            worker.removeEventListener('message', onMsg);
            worker.removeEventListener('error', onErr);
            if (evt.data.wav && evt.data.resolvedStyle) {
              resolve({ wav: evt.data.wav, resolvedStyle: evt.data.resolvedStyle });
            } else {
              reject(new Error(evt.data.error || 'Worker synthesis failed'));
            }
          };
          const onErr = (err: ErrorEvent) => {
            worker.removeEventListener('message', onMsg);
            worker.removeEventListener('error', onErr);
            reject(new Error(err.message || 'Worker runtime error'));
          };
          worker.addEventListener('message', onMsg);
          worker.addEventListener('error', onErr);
          if (wasmBytes) {
            worker.postMessage({ id: reqId, blueprint, requestedStyle, wasmBytes }, [wasmBytes]);
          } else {
            worker.postMessage({ id: reqId, blueprint, requestedStyle, wasmBytes: null });
          }
        });
      } catch {
        // Fallback to main-thread JS synthesis if Worker unavailable
        return renderSmartAccompanimentWav(blueprint, requestedStyle);
      }
    },
    []
  );

  const generateDemoTrack = useCallback(
    async (requestedStyle: BackingStyleId = 'auto') => {
      const store = useStudioStore.getState();
      const score = getActiveScore();

      store.setBackingTrack({ isDecoding: true });

      try {
        const blueprint = score
          ? extractAccompanimentBlueprint(score)
          : buildFallbackBlueprint(store.scoreTempo || 92, store.totalBars || 8);

        // Synthesize in background Web Worker using Rust WASM -> 0ms main-thread audio/UI block!
        const { wav, resolvedStyle } = await renderBackingOffMainThread(blueprint, requestedStyle);
        const styleName = STYLE_LABELS[resolvedStyle][store.locale];
        const dict = translations[store.locale];

        await loadRawBackingArrayBuffer(
          `${store.scoreTitle || 'Score'} · ${styleName}.wav`,
          'audio/wav',
          wav,
          dict.toastSmartBackingReady(styleName, blueprint.bars.length),
          resolvedStyle
        );
      } catch (err) {
        useStudioStore.getState().setBackingTrack({ isDecoding: false });
        const isZh = useStudioStore.getState().locale === 'zh';
        showToast(
          err instanceof Error
            ? isZh
              ? `智能伴奏生成失败：${err.message}`
              : `Smart backing failed: ${err.message}`
            : isZh
              ? '智能伴奏生成失败'
              : 'Smart backing generation failed'
        );
      }
    },
    [getActiveScore, loadRawBackingArrayBuffer, renderBackingOffMainThread, showToast]
  );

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

  const toggleBackingFromHeader = useCallback(() => {
    const store = useStudioStore.getState();
    const dict = translations[store.locale];
    if (store.showBackingPanel) {
      // Panel is open: clicking header backing icon closes panel AND turns off backing audio
      store.setShowBackingPanel(false);
      if (store.backingTrack.loaded && store.backingTrack.enabled) {
        store.setBackingTrack({ enabled: false });
        if (store.masterVolume <= 0.02) {
          store.setMasterVolume(prevMasterVolumeRef.current || 0.9);
        }
        showToast(dict.toastBackingDisabled);
      }
    } else {
      // Panel is closed: open panel and re-enable loaded backing track if it was muted
      store.setShowBackingPanel(true);
      if (store.backingTrack.loaded && !store.backingTrack.enabled) {
        store.setBackingTrack({ enabled: true });
      }
    }
  }, [showToast]);

  return {
    importAudioFile,
    generateDemoTrack,
    removeBackingTrack,
    updateBackingParams,
    toggleBackingOnlyAudio,
    toggleBackingFromHeader,
  };
}
