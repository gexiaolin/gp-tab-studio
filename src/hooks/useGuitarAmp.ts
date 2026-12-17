import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_PEDALBOARD_CONFIG,
  GuitarAmpEngine,
  TONE_PRESETS,
  type AmpDspEngineKind,
  type PedalboardConfig,
} from '@/audio/guitarAmpEngine';
import { useStudioStore } from '@/store/useStudioStore';

const PEDALBOARD_STORAGE_KEY = 'gp-tab-studio:pedalboard-config';

function loadSavedPedalboardConfig(): PedalboardConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_PEDALBOARD_CONFIG };
  try {
    const raw = window.localStorage.getItem(PEDALBOARD_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PEDALBOARD_CONFIG };
    const parsed = JSON.parse(raw) as Partial<PedalboardConfig>;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_PEDALBOARD_CONFIG };
    const merged: PedalboardConfig = { ...DEFAULT_PEDALBOARD_CONFIG, ...parsed };
    // Custom WAV IR binary buffers are session-only; fall back cleanly on reload
    if (merged.cabPreset === 'custom') {
      merged.cabPreset = 'vintage-4x12';
      merged.customIrName = '';
    }
    return merged;
  } catch {
    return { ...DEFAULT_PEDALBOARD_CONFIG };
  }
}

export interface GuitarAmpController {
  config: PedalboardConfig;
  effectiveBpm: number;
  liveInputActive: boolean;
  testRiffActive: boolean;
  outputLevel: number;
  dspEngine: AmpDspEngineKind | null;
  gateOpen: boolean;
  activePresetId: string | null;
  error: string | null;
  updateConfig: (patch: Partial<PedalboardConfig>) => void;
  applyPreset: (presetId: string, patch: Partial<PedalboardConfig>) => void;
  toggleLiveInput: () => Promise<void>;
  toggleTestRiff: () => Promise<void>;
  importCustomIr: (file: File) => Promise<void>;
}

export function useGuitarAmp(): GuitarAmpController {
  const engineRef = useRef<GuitarAmpEngine | null>(null);
  const [config, setConfig] = useState<PedalboardConfig>(loadSavedPedalboardConfig);
  const [liveInputActive, setLiveInputActive] = useState(false);
  const [testRiffActive, setTestRiffActive] = useState(false);
  const [outputLevel, setOutputLevel] = useState(0);
  const [dspEngine, setDspEngine] = useState<AmpDspEngineKind | null>(null);
  const [gateOpen, setGateOpen] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const scoreTempo = useStudioStore((s) => s.scoreTempo);
  const playbackSpeed = useStudioStore((s) => s.playbackSpeed);
  const showPedalboardModal = useStudioStore((s) => s.showPedalboardModal);
  const effectiveBpm = Math.max(30, Math.round((scoreTempo || 100) * (playbackSpeed || 1)));

  useEffect(() => {
    const engine = new GuitarAmpEngine();
    engine.setStatusListener(({ dspEngine: kind, gateOpen: isOpen }) => {
      setDspEngine(kind);
      setGateOpen(isOpen);
    });
    engineRef.current = engine;
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  // Push config + live BPM whenever score speed or knobs change
  useEffect(() => {
    engineRef.current?.applyParameters(config, effectiveBpm);
  }, [config, effectiveBpm]);

  // Persist user's pedalboard setup in localStorage (debounced)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(PEDALBOARD_STORAGE_KEY, JSON.stringify(config));
      } catch {
        // Ignore storage quota errors
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [config]);

  // Detect if current config matches one of the built-in tone presets
  const activePresetId = useMemo(() => {
    for (const preset of TONE_PRESETS) {
      const entries = Object.entries(preset.config) as [
        keyof PedalboardConfig,
        PedalboardConfig[keyof PedalboardConfig],
      ][];
      const matches = entries.every(([k, v]) => config[k] === v);
      if (matches) return preset.id;
    }
    return null;
  }, [config]);

  // Poll output level meter only while modal is open and audio is active
  useEffect(() => {
    if (!showPedalboardModal || (!liveInputActive && !testRiffActive)) {
      setOutputLevel(0);
      return;
    }
    let rafId = 0;
    const tick = () => {
      setOutputLevel(engineRef.current?.getOutputLevel() ?? 0);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [showPedalboardModal, liveInputActive, testRiffActive]);

  const updateConfig = useCallback((patch: Partial<PedalboardConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const applyPreset = useCallback((_presetId: string, patch: Partial<PedalboardConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const toggleLiveInput = useCallback(async () => {
    setError(null);
    const engine = engineRef.current;
    if (!engine) return;
    const isZh = useStudioStore.getState().locale === 'zh';

    if (liveInputActive) {
      engine.stopLiveInput();
      setLiveInputActive(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setError(
        isZh
          ? '当前环境无法访问音频输入设备，可点击「试听干声吉他 Riff」直接体验音色链。'
          : 'Audio input is unavailable here. Click "Audition DI Riff" to preview the full signal chain.'
      );
      return;
    }

    try {
      engine.stopTestRiff();
      setTestRiffActive(false);
      await engine.startLiveInput();
      engine.applyParameters(config, effectiveBpm);
      setDspEngine(engine.getDspEngine());
      setLiveInputActive(true);
    } catch {
      setError(
        isZh
          ? '音频输入权限被拒绝或未找到声卡/麦克风；您仍可点击「试听干声吉他 Riff」试听全部效果器。'
          : 'Audio input permission denied or no interface/mic found. You can still audition all pedals via "Audition DI Riff".'
      );
      setLiveInputActive(false);
    }
  }, [liveInputActive, config, effectiveBpm]);

  const toggleTestRiff = useCallback(async () => {
    setError(null);
    const engine = engineRef.current;
    if (!engine) return;
    const isZh = useStudioStore.getState().locale === 'zh';

    if (testRiffActive) {
      engine.stopTestRiff();
      setTestRiffActive(false);
      return;
    }

    try {
      await engine.startTestRiff();
      engine.applyParameters(config, effectiveBpm);
      setDspEngine(engine.getDspEngine());
      setTestRiffActive(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isZh
            ? '音频引擎启动失败'
            : 'Failed to start guitar amp audio engine'
      );
    }
  }, [testRiffActive, config, effectiveBpm]);

  const importCustomIr = useCallback(async (file: File) => {
    setError(null);
    const engine = engineRef.current;
    if (!engine) return;
    const isZh = useStudioStore.getState().locale === 'zh';
    try {
      const buf = await file.arrayBuffer();
      await engine.loadCustomCabinetIr(buf);
      setDspEngine(engine.getDspEngine());
      setConfig((prev) => ({
        ...prev,
        cabEnabled: true,
        cabPreset: 'custom',
        customIrName: file.name,
      }));
    } catch {
      setError(
        isZh
          ? '箱体 IR 解码失败，请导入标准 .wav 脉冲响应文件。'
          : 'Failed to decode Cabinet IR. Please import a standard .wav impulse response file.'
      );
    }
  }, []);

  return {
    config,
    effectiveBpm,
    liveInputActive,
    testRiffActive,
    outputLevel,
    dspEngine,
    gateOpen,
    activePresetId,
    error,
    updateConfig,
    applyPreset,
    toggleLiveInput,
    toggleTestRiff,
    importCustomIr,
  };
}
