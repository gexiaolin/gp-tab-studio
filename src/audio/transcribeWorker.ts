import type { RawNoteEvent } from '@/utils/guitarFingeringSolver';

interface TranscribeWorkerRequest {
  id: number;
  mono: Float32Array;
  sampleRate: number;
  wasmBytes: ArrayBuffer | null;
}

interface TranscribeWorkerResponse {
  id: number;
  events?: RawNoteEvent[];
  estimatedBpm?: number;
  durationSec?: number;
  engine?: 'rust-wasm' | 'js';
  error?: string;
}

interface TranscribeWasmExports {
  memory: WebAssembly.Memory;
  transcribe_alloc_mono: (len: number) => number;
  transcribe_batch_yin: (
    len: number,
    sampleRate: number,
    winSize: number,
    hopSize: number,
    minFreq: number,
    maxFreq: number,
    threshold: number,
    minRms: number
  ) => number;
  transcribe_out_ptr: () => number;
  transcribe_release: () => void;
}

let cachedWasm: TranscribeWasmExports | null = null;
let wasmFailed = false;

async function ensureWasm(wasmBytes: ArrayBuffer | null): Promise<TranscribeWasmExports | null> {
  if (cachedWasm) return cachedWasm;
  if (wasmFailed || !wasmBytes) return null;
  try {
    const { instance } = await WebAssembly.instantiate(wasmBytes, {});
    const ex = instance.exports as unknown as TranscribeWasmExports;
    if (typeof ex.transcribe_batch_yin === 'function') {
      cachedWasm = ex;
      return ex;
    }
    wasmFailed = true;
    return null;
  } catch {
    wasmFailed = true;
    return null;
  }
}

function freqToMidi(freq: number): number {
  return Math.round(69 + 12 * Math.log2(freq / 440));
}

function detectPitchJsFallback(
  buf: Float32Array,
  sampleRate: number
): { freq: number; clarity: number; rms: number } {
  let sumSq = 0;
  for (let i = 0; i < buf.length; i += 1) sumSq += buf[i] * buf[i];
  const rms = Math.sqrt(sumSq / buf.length);
  if (rms < 0.015) return { freq: 0, clarity: 0, rms };

  const halfLen = buf.length >> 1;
  const minTau = Math.max(2, Math.floor(sampleRate / 1350));
  const maxTau = Math.min(halfLen - 2, Math.floor(sampleRate / 65));
  const yb = new Float32Array(maxTau + 2);

  for (let tau = minTau; tau <= maxTau + 1; tau += 1) {
    let s = 0;
    for (let i = 0; i < halfLen; i += 1) {
      const d = buf[i] - buf[i + tau];
      s += d * d;
    }
    yb[tau] = s;
  }
  yb[0] = 1;
  let run = 0;
  for (let tau = 1; tau <= maxTau + 1; tau += 1) {
    run += yb[tau];
    yb[tau] = run > 0 && tau >= minTau ? (yb[tau] * tau) / run : 1;
  }

  let tauEst = -1;
  for (let tau = minTau; tau <= maxTau; tau += 1) {
    if (yb[tau] < 0.16) {
      while (tau + 1 <= maxTau && yb[tau + 1] < yb[tau]) tau += 1;
      tauEst = tau;
      break;
    }
  }
  if (tauEst < 0) return { freq: 0, clarity: 0, rms };
  return { freq: sampleRate / tauEst, clarity: Math.max(0, Math.min(1, 1 - yb[tauEst])), rms };
}

function framesToNoteEvents(
  packedFrames: Float32Array,
  numFrames: number,
  hopSize: number,
  sampleRate: number,
  totalSamples: number
): { events: RawNoteEvent[]; estimatedBpm: number; durationSec: number } {
  const frameSec = hopSize / sampleRate;
  const rawMidi: (number | null)[] = new Array(numFrames);
  const rmsArr = new Float32Array(numFrames);

  for (let i = 0; i < numFrames; i += 1) {
    const freq = packedFrames[i * 3];
    const clarity = packedFrames[i * 3 + 1];
    rmsArr[i] = packedFrames[i * 3 + 2];
    rawMidi[i] = freq > 0 && clarity > 0.68 ? freqToMidi(freq) : null;
  }

  // 3-frame median filter on MIDI pitch to remove brief transient glitches
  const smoothedMidi: (number | null)[] = new Array(numFrames);
  for (let idx = 0; idx < numFrames; idx += 1) {
    const vals: number[] = [];
    for (let k = Math.max(0, idx - 1); k <= Math.min(numFrames - 1, idx + 1); k += 1) {
      const m = rawMidi[k];
      if (m !== null) vals.push(m);
    }
    if (vals.length < 2) {
      smoothedMidi[idx] = rawMidi[idx];
    } else {
      vals.sort((a, b) => a - b);
      smoothedMidi[idx] = vals[vals.length >> 1];
    }
  }

  // Segment consecutive frames into musical note events (splitting on pitch change or sharp re-pluck onset)
  const events: RawNoteEvent[] = [];
  let segMidi: number | null = null;
  let segStart = 0;
  let segFrames = 0;

  const flushSegment = (endTime: number) => {
    if (segMidi !== null && segFrames >= 3) {
      events.push({
        startSec: segStart,
        durationSec: Math.max(0.05, endTime - segStart),
        midiNotes: [segMidi],
      });
    }
    segMidi = null;
    segFrames = 0;
  };

  for (let i = 0; i < numFrames; i += 1) {
    const m = smoothedMidi[i];
    const rms = rmsArr[i];
    const prevRms = i > 0 ? rmsArr[i - 1] : 0;
    const isStrongOnset = prevRms > 0.005 && rms > prevRms * 1.95 && rms > 0.04;
    const tSec = i * frameSec;

    if (m === null) {
      flushSegment(tSec);
      continue;
    }

    if (segMidi === null) {
      segMidi = m;
      segStart = tSec;
      segFrames = 1;
    } else if (m !== segMidi || (isStrongOnset && segFrames >= 4)) {
      flushSegment(tSec);
      segMidi = m;
      segStart = tSec;
      segFrames = 1;
    } else {
      segFrames += 1;
    }
  }

  flushSegment(totalSamples / sampleRate);

  // Estimate BPM from median inter-onset interval (IOI)
  let estimatedBpm = 100;
  if (events.length >= 4) {
    const iois: number[] = [];
    for (let i = 1; i < events.length; i += 1) {
      const dt = events[i].startSec - events[i - 1].startSec;
      if (dt >= 0.14 && dt <= 1.2) iois.push(dt);
    }
    if (iois.length >= 3) {
      iois.sort((a, b) => a - b);
      const medianIoi = iois[Math.floor(iois.length / 2)];
      let bpm = 60 / medianIoi;
      while (bpm > 155) bpm /= 2;
      while (bpm < 68) bpm *= 2;
      estimatedBpm = Math.round(bpm);
    }
  }

  return {
    events,
    estimatedBpm,
    durationSec: totalSamples / sampleRate,
  };
}

self.onmessage = async (event: MessageEvent<TranscribeWorkerRequest>) => {
  const { id, mono, sampleRate, wasmBytes } = event.data;
  const winSize = 2048;
  const hopSize = 512;

  try {
    const ex = await ensureWasm(wasmBytes);
    if (ex && mono.length >= winSize) {
      const mPtr = ex.transcribe_alloc_mono(mono.length);
      new Float32Array(ex.memory.buffer, mPtr, mono.length).set(mono);
      const numFrames = ex.transcribe_batch_yin(
        mono.length,
        sampleRate,
        winSize,
        hopSize,
        65,
        1350,
        0.16,
        0.015
      );
      const outPtr = ex.transcribe_out_ptr();
      const packedCopy = new Float32Array(numFrames * 3);
      packedCopy.set(new Float32Array(ex.memory.buffer, outPtr, numFrames * 3));
      ex.transcribe_release();

      const res = framesToNoteEvents(packedCopy, numFrames, hopSize, sampleRate, mono.length);
      const resp: TranscribeWorkerResponse = {
        id,
        ...res,
        engine: 'rust-wasm',
      };
      (self as unknown as Worker).postMessage(resp);
      return;
    }

    // JS fallback inside Worker
    const numFrames = mono.length >= winSize ? Math.floor((mono.length - winSize) / hopSize) + 1 : 0;
    const packed = new Float32Array(numFrames * 3);
    const winBuf = new Float32Array(winSize);
    for (let f = 0; f < numFrames; f += 1) {
      const start = f * hopSize;
      winBuf.set(mono.subarray(start, start + winSize));
      const r = detectPitchJsFallback(winBuf, sampleRate);
      packed[f * 3] = r.freq;
      packed[f * 3 + 1] = r.clarity;
      packed[f * 3 + 2] = r.rms;
    }
    const res = framesToNoteEvents(packed, numFrames, hopSize, sampleRate, mono.length);
    const resp: TranscribeWorkerResponse = {
      id,
      ...res,
      engine: 'js',
    };
    (self as unknown as Worker).postMessage(resp);
  } catch (err) {
    const resp: TranscribeWorkerResponse = {
      id,
      error: err instanceof Error ? err.message : 'Audio transcription worker failed',
    };
    (self as unknown as Worker).postMessage(resp);
  }
};
