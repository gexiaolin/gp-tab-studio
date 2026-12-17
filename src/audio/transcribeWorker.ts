import {
  solveOptimalGuitarFingering,
  type FretPlacement,
  type PositionPreference,
  type RawNoteEvent,
  type SolvedEvent,
} from '@/utils/guitarFingeringSolver';
import { STANDARD_GUITAR_TUNING } from '@/utils/music';
import { parseStandardMidiFile, type ParsedMidiTrack } from '@/utils/tabTranscriber';

type WorkerRequest =
  | {
      type: 'audio';
      id: number;
      mono: Float32Array;
      sampleRate: number;
      wasmBytes: ArrayBuffer | null;
    }
  | {
      type: 'midi';
      id: number;
      buffer: ArrayBuffer;
      wasmBytes: ArrayBuffer | null;
    }
  | {
      type: 'solve';
      id: number;
      events: RawNoteEvent[];
      tuning?: number[];
      maxFret?: number;
      preference?: PositionPreference;
      wasmBytes: ArrayBuffer | null;
    };

type WorkerResponse =
  | {
      type: 'audio';
      id: number;
      events?: RawNoteEvent[];
      estimatedBpm?: number;
      durationSec?: number;
      engine?: 'rust-wasm' | 'js';
      error?: string;
    }
  | {
      type: 'midi';
      id: number;
      bpm?: number;
      beatsPerBar?: number;
      tracks?: ParsedMidiTrack[];
      engine?: 'rust-wasm' | 'js';
      error?: string;
    }
  | {
      type: 'solve';
      id: number;
      solved?: SolvedEvent[];
      engine?: 'rust-wasm' | 'js';
      elapsedMs?: number;
      error?: string;
    };

interface TabWasmExports {
  memory: WebAssembly.Memory;
  // Part 3: Batch FFT-YIN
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
  // Part 4: Note segmentation & Viterbi DP fingering solver
  transcribe_segment_notes?: (
    numFrames: number,
    hopSize: number,
    sampleRate: number,
    totalSamples: number,
    minClarity: number
  ) => number;
  segment_out_ptr?: () => number;
  segment_estimated_bpm?: () => number;
  tab_tuning_ptr?: () => number;
  tab_alloc_events?: (packedLen: number) => number;
  tab_solve_fingering?: (
    numEvents: number,
    numStrings: number,
    maxFret: number,
    preference: number
  ) => number;
  tab_out_ptr?: () => number;
  tab_out_len?: () => number;
  tab_release?: () => void;
  // Part 5: Standard MIDI File parser
  midi_alloc_input?: (len: number) => number;
  midi_parse?: (len: number) => number;
  midi_bpm?: () => number;
  midi_beats_per_bar?: () => number;
  midi_track_count?: () => number;
  midi_track_meta_ptr?: () => number;
  midi_names_ptr?: () => number;
  midi_names_len?: () => number;
  midi_events_f32_ptr?: () => number;
  midi_events_notes_meta_ptr?: () => number;
  midi_notes_ptr?: () => number;
  midi_release?: () => void;
}

const PREF_TO_ID: Record<PositionPreference, number> = {
  auto: 0,
  open: 1,
  mid: 2,
  high: 3,
};

const utf8Decoder = new TextDecoder('utf-8');

let cachedWasm: TabWasmExports | null = null;
let wasmFailed = false;

async function ensureWasm(wasmBytes: ArrayBuffer | null): Promise<TabWasmExports | null> {
  if (cachedWasm) return cachedWasm;
  if (wasmFailed || !wasmBytes) return null;
  try {
    const { instance } = await WebAssembly.instantiate(wasmBytes, {});
    const ex = instance.exports as unknown as TabWasmExports;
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

function framesToNoteEventsJs(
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

function handleAudioRequest(
  ex: TabWasmExports | null,
  req: Extract<WorkerRequest, { type: 'audio' }>
): Extract<WorkerResponse, { type: 'audio' }> {
  const { id, mono, sampleRate } = req;
  const winSize = 2048;
  const hopSize = 512;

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

    // Fast path: run segmentation + BPM estimation directly inside Rust WASM (zero intermediate copy!)
    if (
      typeof ex.transcribe_segment_notes === 'function' &&
      typeof ex.segment_out_ptr === 'function' &&
      typeof ex.segment_estimated_bpm === 'function'
    ) {
      const noteCount = ex.transcribe_segment_notes(
        numFrames,
        hopSize,
        sampleRate,
        mono.length,
        0.68
      );
      const segPtr = ex.segment_out_ptr();
      const segView = new Float32Array(ex.memory.buffer, segPtr, noteCount * 3);
      const events: RawNoteEvent[] = new Array(noteCount);
      for (let i = 0; i < noteCount; i += 1) {
        events[i] = {
          startSec: segView[i * 3],
          durationSec: segView[i * 3 + 1],
          midiNotes: [Math.round(segView[i * 3 + 2])],
        };
      }
      const estimatedBpm = Math.round(ex.segment_estimated_bpm());
      ex.transcribe_release();
      ex.tab_release?.();

      return {
        type: 'audio',
        id,
        events,
        estimatedBpm,
        durationSec: mono.length / sampleRate,
        engine: 'rust-wasm',
      };
    }

    // Legacy WASM fallback if segmentation symbol is absent
    const outPtr = ex.transcribe_out_ptr();
    const packedCopy = new Float32Array(numFrames * 3);
    packedCopy.set(new Float32Array(ex.memory.buffer, outPtr, numFrames * 3));
    ex.transcribe_release();
    const res = framesToNoteEventsJs(packedCopy, numFrames, hopSize, sampleRate, mono.length);
    return { type: 'audio', id, ...res, engine: 'rust-wasm' };
  }

  // Pure JS fallback inside Worker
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
  const res = framesToNoteEventsJs(packed, numFrames, hopSize, sampleRate, mono.length);
  return { type: 'audio', id, ...res, engine: 'js' };
}

function handleMidiRequest(
  ex: TabWasmExports | null,
  req: Extract<WorkerRequest, { type: 'midi' }>
): Extract<WorkerResponse, { type: 'midi' }> {
  const { id, buffer } = req;

  if (
    ex &&
    typeof ex.midi_alloc_input === 'function' &&
    typeof ex.midi_parse === 'function' &&
    typeof ex.midi_bpm === 'function' &&
    typeof ex.midi_beats_per_bar === 'function' &&
    typeof ex.midi_track_meta_ptr === 'function' &&
    typeof ex.midi_names_ptr === 'function' &&
    typeof ex.midi_names_len === 'function' &&
    typeof ex.midi_events_f32_ptr === 'function' &&
    typeof ex.midi_events_notes_meta_ptr === 'function' &&
    typeof ex.midi_notes_ptr === 'function'
  ) {
    const bytes = new Uint8Array(buffer);
    const inPtr = ex.midi_alloc_input(bytes.byteLength);
    new Uint8Array(ex.memory.buffer, inPtr, bytes.byteLength).set(bytes);
    const trackCount = ex.midi_parse(bytes.byteLength);

    if (trackCount < 0) {
      ex.midi_release?.();
      const msg =
        trackCount === -1
          ? 'Invalid or truncated MIDI file'
          : trackCount === -2
            ? 'Not a valid Standard MIDI (.mid) file'
            : 'Invalid MIDI header';
      return { type: 'midi', id, error: msg };
    }

    const bpm = ex.midi_bpm();
    const beatsPerBar = ex.midi_beats_per_bar();
    const meta = new Uint32Array(ex.memory.buffer, ex.midi_track_meta_ptr(), trackCount * 5);
    const namesLen = ex.midi_names_len();
    const namesBuf = new Uint8Array(ex.memory.buffer, ex.midi_names_ptr(), namesLen);

    let totalEvents = 0;
    for (let t = 0; t < trackCount; t += 1) {
      totalEvents += meta[t * 5 + 4];
    }
    const evF32 = new Float32Array(ex.memory.buffer, ex.midi_events_f32_ptr(), totalEvents * 2);
    const evNotesMeta = new Uint32Array(
      ex.memory.buffer,
      ex.midi_events_notes_meta_ptr(),
      totalEvents * 2
    );
    let maxNoteEnd = 0;
    for (let e = 0; e < totalEvents; e += 1) {
      const end = evNotesMeta[e * 2] + evNotesMeta[e * 2 + 1];
      if (end > maxNoteEnd) maxNoteEnd = end;
    }
    const notesI32 = new Int32Array(ex.memory.buffer, ex.midi_notes_ptr(), maxNoteEnd);

    const tracks: ParsedMidiTrack[] = new Array(trackCount);
    for (let t = 0; t < trackCount; t += 1) {
      const m = t * 5;
      const nameOff = meta[m];
      const nameLen = meta[m + 1];
      const noteCount = meta[m + 2];
      const evOff = meta[m + 3];
      const evCount = meta[m + 4];

      const name = utf8Decoder.decode(namesBuf.subarray(nameOff, nameOff + nameLen));
      const events: RawNoteEvent[] = new Array(evCount);
      for (let k = 0; k < evCount; k += 1) {
        const ei = evOff + k;
        const nOff = evNotesMeta[ei * 2];
        const nLen = evNotesMeta[ei * 2 + 1];
        const midiNotes: number[] = new Array(nLen);
        for (let j = 0; j < nLen; j += 1) {
          midiNotes[j] = notesI32[nOff + j];
        }
        events[k] = {
          startSec: evF32[ei * 2],
          durationSec: evF32[ei * 2 + 1],
          midiNotes,
        };
      }
      tracks[t] = { index: t, name, noteCount, events };
    }

    ex.midi_release?.();
    return { type: 'midi', id, bpm, beatsPerBar, tracks, engine: 'rust-wasm' };
  }

  // JS fallback
  const parsed = parseStandardMidiFile(buffer);
  return {
    type: 'midi',
    id,
    bpm: parsed.bpm,
    beatsPerBar: parsed.beatsPerBar,
    tracks: parsed.tracks,
    engine: 'js',
  };
}

function handleSolveRequest(
  ex: TabWasmExports | null,
  req: Extract<WorkerRequest, { type: 'solve' }>
): Extract<WorkerResponse, { type: 'solve' }> {
  const { id, events } = req;
  const tuning = req.tuning?.length ? req.tuning : STANDARD_GUITAR_TUNING;
  const maxFret = req.maxFret ?? 20;
  const pref = req.preference ?? 'auto';
  const t0 = performance.now();

  if (
    ex &&
    tuning.length <= 8 &&
    typeof ex.tab_tuning_ptr === 'function' &&
    typeof ex.tab_alloc_events === 'function' &&
    typeof ex.tab_solve_fingering === 'function' &&
    typeof ex.tab_out_ptr === 'function' &&
    typeof ex.tab_out_len === 'function'
  ) {
    const tPtr = ex.tab_tuning_ptr();
    new Int32Array(ex.memory.buffer, tPtr, tuning.length).set(tuning);

    let packedLen = 0;
    for (let i = 0; i < events.length; i += 1) {
      packedLen += 1 + events[i].midiNotes.length;
    }

    const evPtr = ex.tab_alloc_events(packedLen);
    const packed = new Int32Array(ex.memory.buffer, evPtr, packedLen);
    let pos = 0;
    for (let i = 0; i < events.length; i += 1) {
      const notes = events[i].midiNotes;
      packed[pos++] = notes.length;
      for (let k = 0; k < notes.length; k += 1) {
        packed[pos++] = Math.round(notes[k]);
      }
    }

    const solvedCount = ex.tab_solve_fingering(
      events.length,
      tuning.length,
      maxFret,
      PREF_TO_ID[pref]
    );
    const outLen = ex.tab_out_len();
    const outView = new Int32Array(ex.memory.buffer, ex.tab_out_ptr(), outLen);

    const solved: SolvedEvent[] = new Array(solvedCount);
    let r = 0;
    for (let s = 0; s < solvedCount; s += 1) {
      const evIdx = outView[r++];
      const pCount = outView[r++];
      const placements: FretPlacement[] = new Array(pCount);
      for (let p = 0; p < pCount; p += 1) {
        placements[p] = {
          stringNumber: outView[r++],
          fret: outView[r++],
          midi: outView[r++],
        };
      }
      const orig = events[evIdx];
      solved[s] = {
        startSec: orig.startSec,
        durationSec: orig.durationSec,
        placements,
      };
    }

    ex.tab_release?.();
    return {
      type: 'solve',
      id,
      solved,
      engine: 'rust-wasm',
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
    };
  }

  // JS fallback inside Worker
  const solved = solveOptimalGuitarFingering(events, { tuning, maxFret, preference: pref });
  return {
    type: 'solve',
    id,
    solved,
    engine: 'js',
    elapsedMs: Number((performance.now() - t0).toFixed(2)),
  };
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    const ex = await ensureWasm(req.wasmBytes);
    let resp: WorkerResponse;
    if (req.type === 'midi') {
      resp = handleMidiRequest(ex, req);
    } else if (req.type === 'solve') {
      resp = handleSolveRequest(ex, req);
    } else {
      resp = handleAudioRequest(ex, req);
    }
    (self as unknown as Worker).postMessage(resp);
  } catch (err) {
    const resp: WorkerResponse = {
      type: req.type,
      id: req.id,
      error: err instanceof Error ? err.message : 'Transcribe worker failed',
    };
    (self as unknown as Worker).postMessage(resp);
  }
};
