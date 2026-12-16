import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_PEDALBOARD_CONFIG,
  GuitarAmpEngine,
  type PedalboardConfig,
} from '@/audio/guitarAmpEngine';
import { useStudioStore } from '@/store/useStudioStore';

export interface GuitarAmpController {
  config: PedalboardConfig;
  effectiveBpm: number;
  liveInputActive: boolean;
  testRiffActive: boolean;
  outputLevel: number;
  error: string | null;
  updateConfig: (patch: Partial<PedalboardConfig>) => void;
  applyPreset: (patch: Partial<PedalboardConfig>) => void;
  toggleLiveInput: () => Promise<void>;
  toggleTestRiff: () => Promise<void>;
  importCustomIr: (file: File) => Promise<void>;
}

export function useGuitarAmp(): GuitarAmpController {
  const engineRef = useRef<GuitarAmpEngine | null>(null);
  const [config, setConfig] = useState<PedalboardConfig>({ ...DEFAULT_PEDALBOARD_CONFIG });
  const [liveInputActive, setLiveInputActive] = useState(false);
  const [testRiffActive, setTestRiffActive] = useState(false);
  const [outputLevel, setOutputLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const scoreTempo = useStudioStore((s) => s.scoreTempo);
  const playbackSpeed = useStudioStore((s) => s.playbackSpeed);
  const showPedalboardModal = useStudioStore((s) => s.showPedalboardModal);
  const effectiveBpm = Math.max(30, Math.round((scoreTempo || 100) * (playbackSpeed || 1)));

  useEffect(() => {
    const engine = new GuitarAmpEngine();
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

  const applyPreset = useCallback((patch: Partial<PedalboardConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const toggleLiveInput = useCallback(async () => {
    setError(null);
    const engine = engineRef.current;
    if (!engine) return;

    if (liveInputActive) {
      engine.stopLiveInput();
      setLiveInputActive(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setError('当前环境无法访问音频输入设备，可点击「试听干声吉他 Riff」直接体验音色链。');
      return;
    }

    try {
      engine.stopTestRiff();
      setTestRiffActive(false);
      await engine.startLiveInput();
      engine.applyParameters(config, effectiveBpm);
      setLiveInputActive(true);
    } catch {
      setError('音频输入权限被拒绝或未找到声卡/麦克风；您仍可点击「试听干声吉他 Riff」试听全部效果器。');
      setLiveInputActive(false);
    }
  }, [liveInputActive, config, effectiveBpm]);

  const toggleTestRiff = useCallback(async () => {
    setError(null);
    const engine = engineRef.current;
    if (!engine) return;

    if (testRiffActive) {
      engine.stopTestRiff();
      setTestRiffActive(false);
      return;
    }

    try {
      await engine.startTestRiff();
      engine.applyParameters(config, effectiveBpm);
      setTestRiffActive(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '音频引擎启动失败');
    }
  }, [testRiffActive, config, effectiveBpm]);

  const importCustomIr = useCallback(async (file: File) => {
    setError(null);
    const engine = engineRef.current;
    if (!engine) return;
    try {
      const buf = await file.arrayBuffer();
      await engine.loadCustomCabinetIr(buf);
      setConfig((prev) => ({
        ...prev,
        cabEnabled: true,
        cabPreset: 'custom',
        customIrName: file.name,
      }));
    } catch {
      setError('箱体 IR 解码失败，请导入标准 .wav 脉冲响应文件。');
    }
  }, []);

  return {
    config,
    effectiveBpm,
    liveInputActive,
    testRiffActive,
    outputLevel,
    error,
    updateConfig,
    applyPreset,
    toggleLiveInput,
    toggleTestRiff,
    importCustomIr,
  };
}
