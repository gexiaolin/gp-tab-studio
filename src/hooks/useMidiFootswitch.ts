import { useCallback, useEffect, useRef, useState } from 'react';
import { useStudioStore } from '@/store/useStudioStore';

export type MidiActionId =
  | 'playPause'
  | 'stop'
  | 'toggleLoop'
  | 'speedDown'
  | 'speedUp'
  | 'toggleMetronome'
  | 'waitModeNext'
  | 'togglePedalboard';

export interface MidiBinding {
  kind: 'cc' | 'pc' | 'note';
  number: number;
  label: string;
}

export type MidiBindingMap = Partial<Record<MidiActionId, MidiBinding>>;

export interface MidiDeviceInfo {
  id: string;
  name: string;
  manufacturer: string;
  state: string;
}

export interface MidiLogEntry {
  id: string;
  timestamp: string;
  message: string;
  triggeredAction?: MidiActionId;
}

const STORAGE_KEY = 'gp-tab-studio:midi-bindings';

export const DEFAULT_MIDI_BINDINGS: MidiBindingMap = {
  playPause: { kind: 'pc', number: 0, label: 'PC #0 (Foot A)' },
  stop: { kind: 'pc', number: 1, label: 'PC #1 (Foot B)' },
  toggleLoop: { kind: 'pc', number: 2, label: 'PC #2 (Foot C)' },
  speedDown: { kind: 'pc', number: 3, label: 'PC #3 (Foot D)' },
  waitModeNext: { kind: 'cc', number: 64, label: 'CC #64 (Sustain)' },
};

function loadSavedBindings(): MidiBindingMap {
  if (typeof window === 'undefined') return { ...DEFAULT_MIDI_BINDINGS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_MIDI_BINDINGS };
    const parsed = JSON.parse(raw) as MidiBindingMap;
    return parsed && typeof parsed === 'object' ? parsed : { ...DEFAULT_MIDI_BINDINGS };
  } catch {
    return { ...DEFAULT_MIDI_BINDINGS };
  }
}

function saveBindings(map: MidiBindingMap) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage write errors
  }
}

function formatMidiBindingLabel(kind: 'cc' | 'pc' | 'note', num: number): string {
  if (kind === 'pc') return `PC #${num}`;
  if (kind === 'cc') return `CC #${num}`;
  return `Note #${num}`;
}

export interface MidiFootswitchState {
  supported: boolean;
  connected: boolean;
  devices: MidiDeviceInfo[];
  bindings: MidiBindingMap;
  learningAction: MidiActionId | null;
  logs: MidiLogEntry[];
  error: string | null;
  connectMidi: () => Promise<void>;
  startLearn: (action: MidiActionId) => void;
  cancelLearn: () => void;
  clearBinding: (action: MidiActionId) => void;
  resetDefaults: () => void;
  triggerAction: (action: MidiActionId, sourceLabel?: string) => void;
}

export function useMidiFootswitch(
  handlers: Record<MidiActionId, () => void>
): MidiFootswitchState {
  const supported =
    typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function';

  const [connected, setConnected] = useState(false);
  const [devices, setDevices] = useState<MidiDeviceInfo[]>([]);
  const [bindings, setBindings] = useState<MidiBindingMap>(loadSavedBindings);
  const [learningAction, setLearningAction] = useState<MidiActionId | null>(null);
  const [logs, setLogs] = useState<MidiLogEntry[]>([]);
  const [error, setError] = useState<string | null>(null);

  const midiAccessRef = useRef<MIDIAccess | null>(null);
  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;
  const learningRef = useRef(learningAction);
  learningRef.current = learningAction;
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const lastTriggerTimeRef = useRef<number>(0);

  const pushLog = useCallback((message: string, triggeredAction?: MidiActionId) => {
    const now = new Date();
    const ts = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(
      2,
      '0'
    )}:${String(now.getSeconds()).padStart(2, '0')}`;
    setLogs((prev) => [
      { id: `${Date.now()}-${Math.random()}`, timestamp: ts, message, triggeredAction },
      ...prev.slice(0, 14),
    ]);
  }, []);

  const triggerAction = useCallback(
    (action: MidiActionId, sourceLabel = 'Virtual') => {
      handlersRef.current[action]?.();
      pushLog(sourceLabel, action);
    },
    [pushLog]
  );

  const handleMidiMessage = useCallback(
    (data: Uint8Array | null) => {
      if (!data || data.length < 2) return;
      const status = data[0];
      const command = status & 0xf0;
      const channel = (status & 0x0f) + 1;
      const data1 = data[1];
      const data2 = data.length > 2 ? data[2] : 0;

      let kind: 'cc' | 'pc' | 'note' | null = null;
      if (command === 0xc0) {
        kind = 'pc';
      } else if (command === 0xb0 && data2 > 0) {
        kind = 'cc';
      } else if (command === 0x90 && data2 > 0) {
        kind = 'note';
      }

      if (!kind) return;

      // Debounce rapid mechanical footswitch bounce (<140ms)
      const now = performance.now();
      if (now - lastTriggerTimeRef.current < 140) return;
      lastTriggerTimeRef.current = now;

      const label = formatMidiBindingLabel(kind, data1);
      const rawMsg = `CH${channel} · ${label}${kind !== 'pc' ? ` (${data2})` : ''}`;

      // MIDI Learn mode intercepts next message and binds it
      const learning = learningRef.current;
      if (learning) {
        const nextBindings: MidiBindingMap = {
          ...bindingsRef.current,
          [learning]: { kind, number: data1, label },
        };
        setBindings(nextBindings);
        saveBindings(nextBindings);
        setLearningAction(null);
        pushLog(`${rawMsg} → Bound`, learning);
        return;
      }

      // Match against configured bindings
      const entries = Object.entries(bindingsRef.current) as [MidiActionId, MidiBinding | undefined][];
      for (const [actionId, binding] of entries) {
        if (binding && binding.kind === kind && binding.number === data1) {
          handlersRef.current[actionId]?.();
          pushLog(rawMsg, actionId);
          return;
        }
      }

      pushLog(rawMsg);
    },
    [pushLog]
  );

  const syncInputs = useCallback(
    (access: MIDIAccess) => {
      const list: MidiDeviceInfo[] = [];
      access.inputs.forEach((input) => {
        list.push({
          id: input.id,
          name: input.name || 'MIDI Device',
          manufacturer: input.manufacturer || '',
          state: input.state,
        });
        input.onmidimessage = (evt) => handleMidiMessage(evt.data);
      });
      setDevices(list);
    },
    [handleMidiMessage]
  );

  const connectMidi = useCallback(async () => {
    setError(null);
    const isZh = useStudioStore.getState().locale === 'zh';
    if (!supported) {
      setError(
        isZh
          ? '当前浏览器暂不支持 Web MIDI API（推荐使用 Chrome / Edge 或桌面版）。'
          : 'Web MIDI API is not supported in this browser (use Chrome / Edge or the Desktop app).'
      );
      return;
    }

    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      midiAccessRef.current = access;
      setConnected(true);
      syncInputs(access);
      access.onstatechange = () => syncInputs(access);
    } catch {
      setError(
        isZh
          ? '无法连接 MIDI 设备，请检查浏览器或系统 MIDI 权限。'
          : 'Could not connect to MIDI devices. Check browser or OS MIDI permissions.'
      );
    }
  }, [supported, syncInputs]);

  // Clean up listeners on unmount
  useEffect(() => {
    return () => {
      const access = midiAccessRef.current;
      if (access) {
        access.onstatechange = null;
        access.inputs.forEach((input) => {
          input.onmidimessage = null;
        });
      }
    };
  }, []);

  const startLearn = useCallback((action: MidiActionId) => {
    setLearningAction(action);
  }, []);

  const cancelLearn = useCallback(() => {
    setLearningAction(null);
  }, []);

  const clearBinding = useCallback((action: MidiActionId) => {
    setBindings((prev) => {
      const next = { ...prev };
      delete next[action];
      saveBindings(next);
      return next;
    });
  }, []);

  const resetDefaults = useCallback(() => {
    const fresh = { ...DEFAULT_MIDI_BINDINGS };
    setBindings(fresh);
    saveBindings(fresh);
    setLearningAction(null);
  }, []);

  return {
    supported,
    connected,
    devices,
    bindings,
    learningAction,
    logs,
    error,
    connectMidi,
    startLearn,
    cancelLearn,
    clearBinding,
    resetDefaults,
    triggerAction,
  };
}
