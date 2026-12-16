import { fetchDspWasmBytes } from '@/audio/dspWasmLoader';
import { midiToNoteName } from '@/utils/music';

interface YinWasmExports {
  memory: WebAssembly.Memory;
  yin_input_ptr: () => number;
  yin_detect: (
    len: number,
    sampleRate: number,
    minFreq: number,
    maxFreq: number,
    threshold: number,
    minRms: number
  ) => number;
  yin_result_freq: () => number;
  yin_result_clarity: () => number;
}

let pitchWasmExports: YinWasmExports | null = null;
let pitchWasmInputPtr = 0;
let pitchWasmMemBuf: ArrayBuffer | null = null;
let pitchWasmInputView: Float32Array | null = null;
let pitchWasmInitPromise: Promise<boolean> | null = null;

/**
 * Lazily instantiates the Rust WASM FFT-YIN pitch detector once for real-time
 * Tuner & Wait Mode calls (16x faster than JS O(N^2), zero GC allocations).
 */
export function warmupPitchWasm(): Promise<boolean> {
  if (pitchWasmExports) return Promise.resolve(true);
  if (pitchWasmInitPromise) return pitchWasmInitPromise;

  pitchWasmInitPromise = (async () => {
    try {
      const bytes = await fetchDspWasmBytes();
      if (!bytes || typeof WebAssembly === 'undefined') return false;
      const { instance } = await WebAssembly.instantiate(bytes, {});
      const ex = instance.exports as unknown as YinWasmExports;
      if (typeof ex.yin_detect === 'function' && typeof ex.yin_input_ptr === 'function') {
        pitchWasmInputPtr = ex.yin_input_ptr();
        pitchWasmExports = ex;
        pitchWasmMemBuf = ex.memory.buffer;
        pitchWasmInputView = new Float32Array(pitchWasmMemBuf, pitchWasmInputPtr, 4096);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  })();

  return pitchWasmInitPromise;
}

export function isPitchWasmReady(): boolean {
  return pitchWasmExports !== null;
}

export interface PitchDetectionResult {
  frequency: number;
  clarity: number;
}

export interface PitchInfo {
  midi: number;
  noteName: string;
  octave: number;
  cents: number;
  targetFrequency: number;
}

export interface TuningPreset {
  id: string;
  nameZh: string;
  nameEn: string;
  /** High-to-low MIDI pitches matching alphaTab Staff.tuning order */
  tuning: number[];
}

export const TUNING_PRESETS: TuningPreset[] = [
  { id: 'standard-e', nameZh: '标准调弦 (Standard E)', nameEn: 'Standard E', tuning: [64, 59, 55, 50, 45, 40] },
  { id: 'drop-d', nameZh: 'Drop D', nameEn: 'Drop D', tuning: [64, 59, 55, 50, 45, 38] },
  { id: 'eb-standard', nameZh: '降半音 (Eb Standard)', nameEn: 'Eb Standard', tuning: [63, 58, 54, 49, 44, 39] },
  { id: 'd-standard', nameZh: '降全音 (D Standard)', nameEn: 'D Standard', tuning: [62, 57, 53, 48, 43, 38] },
  { id: 'dadgad', nameZh: 'DADGAD (凯尔特指弹)', nameEn: 'DADGAD', tuning: [62, 57, 55, 50, 45, 38] },
  { id: 'open-g', nameZh: 'Open G', nameEn: 'Open G', tuning: [62, 59, 55, 50, 43, 38] },
  { id: 'bass-4', nameZh: '4 弦贝斯标准 (E A D G)', nameEn: '4-String Bass', tuning: [43, 38, 33, 28] },
  { id: 'bass-drop-d', nameZh: '4 弦贝斯 Drop D', nameEn: 'Bass Drop D', tuning: [43, 38, 33, 26] },
];

export function midiToFrequency(midi: number, a4Hz = 440): number {
  return a4Hz * Math.pow(2, (midi - 69) / 12);
}

export function frequencyToPitchInfo(frequency: number, a4Hz = 440): PitchInfo {
  const exactMidi = 69 + 12 * Math.log2(frequency / a4Hz);
  const nearestMidi = Math.round(exactMidi);
  const cents = Math.round((exactMidi - nearestMidi) * 100);
  const targetFrequency = midiToFrequency(nearestMidi, a4Hz);
  const noteName = midiToNoteName(nearestMidi, false);
  const octave = Math.floor(nearestMidi / 12) - 1;
  return {
    midi: nearestMidi,
    noteName,
    octave,
    cents,
    targetFrequency,
  };
}

export function centsBetween(freq: number, targetFreq: number): number {
  if (freq <= 0 || targetFreq <= 0) return 0;
  return Math.round(1200 * Math.log2(freq / targetFreq));
}

export function findClosestTargetString(
  frequency: number,
  tuningHighToLow: number[],
  a4Hz = 440
): {
  /** 0-based index in tuningHighToLow (0 = highest string) */
  index: number;
  /** 1-based guitar string number (1 = highest string) */
  stringNumber: number;
  targetMidi: number;
  targetFrequency: number;
  cents: number;
} | null {
  if (tuningHighToLow.length === 0 || frequency <= 0) return null;

  let bestIdx = 0;
  let bestAbsCents = Number.POSITIVE_INFINITY;
  let bestCents = 0;
  let bestFreq = 0;

  for (let i = 0; i < tuningHighToLow.length; i += 1) {
    const targetFreq = midiToFrequency(tuningHighToLow[i], a4Hz);
    const cents = centsBetween(frequency, targetFreq);
    const absCents = Math.abs(cents);
    if (absCents < bestAbsCents) {
      bestAbsCents = absCents;
      bestIdx = i;
      bestCents = cents;
      bestFreq = targetFreq;
    }
  }

  return {
    index: bestIdx,
    stringNumber: bestIdx + 1,
    targetMidi: tuningHighToLow[bestIdx],
    targetFrequency: bestFreq,
    cents: bestCents,
  };
}

/**
 * YIN fundamental frequency estimator optimized for guitar & bass range (30 Hz - 1400 Hz).
 * Automatically delegates to the Rust WASM FFT-YIN O(N log N) accelerator when ready,
 * with transparent JS fallback.
 */
export function detectPitchYin(
  buffer: Float32Array,
  sampleRate: number,
  options?: { minFreq?: number; maxFreq?: number; threshold?: number; minRms?: number }
): PitchDetectionResult | null {
  const minFreq = options?.minFreq ?? 30;
  const maxFreq = options?.maxFreq ?? 1400;
  const threshold = options?.threshold ?? 0.14;
  const minRms = options?.minRms ?? 0.012;

  // Fast path: Rust WASM FFT-YIN (16x faster, zero GC allocations)
  const n = buffer.length;
  if (
    pitchWasmExports &&
    n >= 512 &&
    n <= 4096 &&
    (n & (n - 1)) === 0
  ) {
    if (pitchWasmMemBuf !== pitchWasmExports.memory.buffer || !pitchWasmInputView) {
      pitchWasmInputPtr = pitchWasmExports.yin_input_ptr();
      pitchWasmMemBuf = pitchWasmExports.memory.buffer;
      pitchWasmInputView = new Float32Array(pitchWasmMemBuf, pitchWasmInputPtr, 4096);
    }
    pitchWasmInputView.set(buffer, 0);
    const ok = pitchWasmExports.yin_detect(n, sampleRate, minFreq, maxFreq, threshold, minRms);
    if (!ok) return null;
    return {
      frequency: pitchWasmExports.yin_result_freq(),
      clarity: pitchWasmExports.yin_result_clarity(),
    };
  }

  // 1. RMS silence / noise gate
  let sumSq = 0;
  for (let i = 0; i < buffer.length; i += 1) {
    const v = buffer[i];
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / buffer.length);
  if (rms < minRms) return null;

  const halfLen = Math.floor(buffer.length / 2);
  const minTau = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxTau = Math.min(halfLen - 2, Math.floor(sampleRate / minFreq));
  if (maxTau <= minTau) return null;

  const yinBuffer = new Float32Array(maxTau + 2);

  // 2. Difference function d(tau)
  for (let tau = minTau; tau <= maxTau + 1; tau += 1) {
    let sum = 0;
    for (let i = 0; i < halfLen; i += 1) {
      const diff = buffer[i] - buffer[i + tau];
      sum += diff * diff;
    }
    yinBuffer[tau] = sum;
  }

  // 3. Cumulative mean normalized difference d'(tau)
  yinBuffer[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxTau + 1; tau += 1) {
    runningSum += yinBuffer[tau];
    if (runningSum > 0 && tau >= minTau) {
      yinBuffer[tau] = (yinBuffer[tau] * tau) / runningSum;
    } else if (tau < minTau) {
      yinBuffer[tau] = 1;
    }
  }

  // 4. Absolute threshold search (first local minimum below threshold)
  let tauEstimate = -1;
  for (let tau = minTau; tau <= maxTau; tau += 1) {
    if (yinBuffer[tau] < threshold) {
      while (tau + 1 <= maxTau && yinBuffer[tau + 1] < yinBuffer[tau]) {
        tau += 1;
      }
      tauEstimate = tau;
      break;
    }
  }

  // Fallback to global minimum if clarity is still decent
  if (tauEstimate === -1) {
    let globalMin = 1;
    for (let tau = minTau; tau <= maxTau; tau += 1) {
      if (yinBuffer[tau] < globalMin) {
        globalMin = yinBuffer[tau];
        tauEstimate = tau;
      }
    }
    if (globalMin > 0.28 || tauEstimate === -1) return null;
  }

  // 5. Parabolic interpolation for sub-sample precision
  let betterTau = tauEstimate;
  if (tauEstimate > minTau && tauEstimate < maxTau) {
    const s0 = yinBuffer[tauEstimate - 1];
    const s1 = yinBuffer[tauEstimate];
    const s2 = yinBuffer[tauEstimate + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-6) {
      betterTau = tauEstimate + (s2 - s0) / denom;
    }
  }

  const frequency = sampleRate / betterTau;
  if (!Number.isFinite(frequency) || frequency < minFreq || frequency > maxFreq) {
    return null;
  }

  const clarity = Math.max(0, Math.min(1, 1 - yinBuffer[tauEstimate]));
  return { frequency, clarity };
}

let refAudioCtx: AudioContext | null = null;

/**
 * Synthesizes a warm plucked guitar-like reference pitch for tuning by ear.
 */
export function playPluckedReferenceTone(frequency: number): void {
  if (typeof window === 'undefined') return;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  if (!refAudioCtx || refAudioCtx.state === 'closed') {
    refAudioCtx = new AudioCtx();
  }
  if (refAudioCtx.state === 'suspended') {
    void refAudioCtx.resume();
  }

  const now = refAudioCtx.currentTime;
  const duration = 1.9;

  const masterGain = refAudioCtx.createGain();
  masterGain.gain.setValueAtTime(0.001, now);
  masterGain.gain.linearRampToValueAtTime(0.32, now + 0.012);
  masterGain.gain.exponentialRampToValueAtTime(0.0008, now + duration);

  const filter = refAudioCtx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.min(5200, frequency * 7), now);
  filter.frequency.exponentialRampToValueAtTime(Math.max(420, frequency * 2.2), now + duration * 0.75);

  const osc1 = refAudioCtx.createOscillator();
  osc1.type = 'triangle';
  osc1.frequency.setValueAtTime(frequency, now);

  const osc2 = refAudioCtx.createOscillator();
  osc2.type = 'sine';
  osc2.frequency.setValueAtTime(frequency * 2, now);

  const osc2Gain = refAudioCtx.createGain();
  osc2Gain.gain.setValueAtTime(0.18, now);
  osc2Gain.gain.exponentialRampToValueAtTime(0.01, now + 0.6);

  osc1.connect(filter);
  osc2.connect(osc2Gain);
  osc2Gain.connect(filter);
  filter.connect(masterGain);
  masterGain.connect(refAudioCtx.destination);

  osc1.start(now);
  osc2.start(now);
  osc1.stop(now + duration + 0.05);
  osc2.stop(now + duration + 0.05);
}
