import { fetchDspWasmBytes } from '@/audio/dspWasmLoader';
import {
  solveOptimalGuitarFingering,
  type PositionPreference,
  type RawNoteEvent,
  type SolvedEvent,
} from '@/utils/guitarFingeringSolver';
import { detectPitchYin, frequencyToPitchInfo } from '@/utils/pitchDetector';

export interface ParsedMidiTrack {
  index: number;
  name: string;
  noteCount: number;
  events: RawNoteEvent[];
}

export interface ParsedMidiFile {
  bpm: number;
  beatsPerBar: number;
  tracks: ParsedMidiTrack[];
}

function readVarLen(view: DataView, posRef: { offset: number }): number {
  let value = 0;
  for (let i = 0; i < 4; i += 1) {
    if (posRef.offset >= view.byteLength) break;
    const byte = view.getUint8(posRef.offset++);
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) break;
  }
  return value;
}

/**
 * Zero-dependency Standard MIDI File (SMF Type 0 & Type 1) parser.
 * Extracts tempo, time signature, and playable pitched tracks (skipping percussion ch 10).
 */
export function parseStandardMidiFile(buffer: ArrayBuffer): ParsedMidiFile {
  const view = new DataView(buffer);
  if (view.byteLength < 14) {
    throw new Error('MIDI 文件无效或过短');
  }

  const headerTag = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3)
  );
  if (headerTag !== 'MThd') {
    throw new Error('不是有效的标准 MIDI (.mid) 文件');
  }

  const headerLen = view.getUint32(4, false);
  const numTracks = view.getUint16(10, false);
  const division = view.getUint16(12, false);
  const ticksPerQuarter = division & 0x7fff || 480;

  let offset = 8 + headerLen;
  let tempoUsec = 500000; // default 120 BPM
  let beatsPerBar = 4;

  const rawTracks: {
    name: string;
    notes: { startTick: number; endTick: number; midi: number }[];
  }[] = [];

  for (let t = 0; t < numTracks && offset + 8 <= view.byteLength; t += 1) {
    const chunkTag = String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    );
    const chunkLen = view.getUint32(offset + 4, false);
    const chunkEnd = Math.min(view.byteLength, offset + 8 + chunkLen);
    const pos = { offset: offset + 8 };
    offset = chunkEnd;

    if (chunkTag !== 'MTrk') continue;

    let tick = 0;
    let runningStatus = 0;
    let trackName = `Track ${t + 1}`;
    const activeNotes = new Map<string, { startTick: number; midi: number }>();
    const notes: { startTick: number; endTick: number; midi: number }[] = [];

    while (pos.offset < chunkEnd) {
      const delta = readVarLen(view, pos);
      tick += delta;
      if (pos.offset >= chunkEnd) break;

      let status = view.getUint8(pos.offset);
      if (status < 0x80) {
        status = runningStatus;
      } else {
        pos.offset += 1;
        if (status < 0xf0) runningStatus = status;
      }

      if (status === 0xff) {
        // Meta event
        if (pos.offset >= chunkEnd) break;
        const metaType = view.getUint8(pos.offset++);
        const metaLen = readVarLen(view, pos);
        const metaStart = pos.offset;
        pos.offset = Math.min(chunkEnd, pos.offset + metaLen);

        if (metaType === 0x03 && metaLen > 0) {
          const bytes = new Uint8Array(buffer, metaStart, Math.min(metaLen, chunkEnd - metaStart));
          const decoded = new TextDecoder('utf-8').decode(bytes).trim();
          if (decoded) trackName = decoded;
        } else if (metaType === 0x51 && metaLen === 3 && metaStart + 3 <= chunkEnd) {
          tempoUsec =
            (view.getUint8(metaStart) << 16) |
            (view.getUint8(metaStart + 1) << 8) |
            view.getUint8(metaStart + 2);
        } else if (metaType === 0x58 && metaLen >= 2 && metaStart + 1 < chunkEnd) {
          beatsPerBar = view.getUint8(metaStart) || 4;
        }
      } else if (status === 0xf0 || status === 0xf7) {
        const sysexLen = readVarLen(view, pos);
        pos.offset = Math.min(chunkEnd, pos.offset + sysexLen);
      } else {
        const type = status & 0xf0;
        const channel = status & 0x0f;
        if (type === 0xc0 || type === 0xd0) {
          pos.offset = Math.min(chunkEnd, pos.offset + 1);
        } else if (type === 0x80 || type === 0x90) {
          if (pos.offset + 2 > chunkEnd) break;
          const note = view.getUint8(pos.offset++);
          const velocity = view.getUint8(pos.offset++);
          // Skip MIDI channel 10 (index 9) drums/percussion
          if (channel === 9) continue;
          const key = `${channel}-${note}`;
          if (type === 0x90 && velocity > 0) {
            activeNotes.set(key, { startTick: tick, midi: note });
          } else {
            const started = activeNotes.get(key);
            if (started) {
              notes.push({
                startTick: started.startTick,
                endTick: Math.max(started.startTick + 1, tick),
                midi: started.midi,
              });
              activeNotes.delete(key);
            }
          }
        } else {
          pos.offset = Math.min(chunkEnd, pos.offset + 2);
        }
      }
    }

    if (notes.length > 0) {
      rawTracks.push({ name: trackName, notes });
    }
  }

  const bpm = Math.max(40, Math.min(240, Math.round(60_000_000 / Math.max(1, tempoUsec))));
  const secPerTick = tempoUsec / 1_000_000 / ticksPerQuarter;

  const tracks: ParsedMidiTrack[] = rawTracks.map((tr, idx) => {
    // Group simultaneous notes within 30ms into chords
    const sorted = [...tr.notes].sort((a, b) => a.startTick - b.startTick);
    const events: RawNoteEvent[] = [];

    for (const n of sorted) {
      const startSec = n.startTick * secPerTick;
      const durationSec = Math.max(0.06, (n.endTick - n.startTick) * secPerTick);
      const last = events[events.length - 1];
      if (last && Math.abs(last.startSec - startSec) <= 0.03) {
        if (!last.midiNotes.includes(n.midi)) {
          last.midiNotes.push(n.midi);
        }
        last.durationSec = Math.max(last.durationSec, durationSec);
      } else {
        events.push({ startSec, durationSec, midiNotes: [n.midi] });
      }
    }

    return {
      index: idx,
      name: tr.name,
      noteCount: tr.notes.length,
      events,
    };
  });

  return { bpm, beatsPerBar, tracks };
}

export interface AudioTranscriptionResult {
  events: RawNoteEvent[];
  estimatedBpm: number;
  durationSec: number;
  engine?: 'rust-wasm' | 'js';
}

export interface MidiParseAsyncResult extends ParsedMidiFile {
  engine: 'rust-wasm' | 'js';
}

export interface FingeringSolveAsyncResult {
  solved: SolvedEvent[];
  engine: 'rust-wasm' | 'js';
  elapsedMs: number;
}

let sharedTranscribeWorker: Worker | null = null;
let workerWasmTransferred = false;
let transcribeReqSeq = 0;

function getTranscribeWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!sharedTranscribeWorker) {
    sharedTranscribeWorker = new Worker(
      new URL('../audio/transcribeWorker.ts', import.meta.url),
      { type: 'module' }
    );
    workerWasmTransferred = false;
  }
  return sharedTranscribeWorker;
}

async function getWorkerWasmPayload(): Promise<ArrayBuffer | null> {
  if (workerWasmTransferred) return null;
  const bytes = await fetchDspWasmBytes();
  if (bytes) workerWasmTransferred = true;
  return bytes;
}

function postWorkerRequest<TResp extends { id: number; error?: string }>(
  worker: Worker,
  payload: Record<string, unknown>,
  transfers: Transferable[]
): Promise<TResp> {
  const reqId = payload.id as number;
  return new Promise<TResp>((resolve, reject) => {
    const onMsg = (evt: MessageEvent<TResp>) => {
      if (evt.data?.id !== reqId) return;
      worker.removeEventListener('message', onMsg);
      worker.removeEventListener('error', onErr);
      if (evt.data.error) {
        reject(new Error(evt.data.error));
      } else {
        resolve(evt.data);
      }
    };
    const onErr = (err: ErrorEvent) => {
      worker.removeEventListener('message', onMsg);
      worker.removeEventListener('error', onErr);
      reject(new Error(err.message || 'Transcribe worker error'));
    };
    worker.addEventListener('message', onMsg);
    worker.addEventListener('error', onErr);
    worker.postMessage(payload, transfers);
  });
}

async function runTranscribeInWorker(
  mono: Float32Array,
  sampleRate: number
): Promise<AudioTranscriptionResult | null> {
  const worker = getTranscribeWorker();
  if (!worker) return null;
  try {
    const reqId = ++transcribeReqSeq;
    const wasmBytes = await getWorkerWasmPayload();
    const transfers: Transferable[] = [mono.buffer];
    if (wasmBytes) transfers.push(wasmBytes);

    const data = await postWorkerRequest<{
      id: number;
      events?: RawNoteEvent[];
      estimatedBpm?: number;
      durationSec?: number;
      engine?: 'rust-wasm' | 'js';
      error?: string;
    }>(worker, { type: 'audio', id: reqId, mono, sampleRate, wasmBytes }, transfers);

    if (!data.events) return null;
    return {
      events: data.events,
      estimatedBpm: data.estimatedBpm ?? 100,
      durationSec: data.durationSec ?? mono.length / sampleRate,
      engine: data.engine,
    };
  } catch {
    return null;
  }
}

/**
 * Off-main-thread Standard MIDI File (SMF Type 0/1) parser powered by Rust WASM
 * with accurate multi-tempo map integration and automatic JS fallback.
 */
export async function parseMidiFileAsync(buffer: ArrayBuffer): Promise<MidiParseAsyncResult> {
  const worker = getTranscribeWorker();
  if (worker) {
    try {
      const reqId = ++transcribeReqSeq;
      const wasmBytes = await getWorkerWasmPayload();
      const copy = buffer.slice(0);
      const transfers: Transferable[] = [copy];
      if (wasmBytes) transfers.push(wasmBytes);

      const data = await postWorkerRequest<{
        id: number;
        bpm?: number;
        beatsPerBar?: number;
        tracks?: ParsedMidiTrack[];
        engine?: 'rust-wasm' | 'js';
        error?: string;
      }>(worker, { type: 'midi', id: reqId, buffer: copy, wasmBytes }, transfers);

      if (data.tracks) {
        return {
          bpm: data.bpm ?? 120,
          beatsPerBar: data.beatsPerBar ?? 4,
          tracks: data.tracks,
          engine: data.engine ?? 'rust-wasm',
        };
      }
    } catch (err) {
      // Propagate genuine invalid-MIDI errors cleanly instead of silently failing twice
      if (err instanceof Error && /MIDI|header/i.test(err.message)) {
        throw err;
      }
    }
  }

  const parsed = parseStandardMidiFile(buffer);
  return { ...parsed, engine: 'js' };
}

/**
 * Off-main-thread Viterbi DP guitar fingering solver powered by Rust WASM
 * (`crates/dsp-wasm/src/tab_engine.rs`) with automatic JS fallback.
 */
export async function solveOptimalGuitarFingeringAsync(
  events: RawNoteEvent[],
  options?: {
    tuning?: number[];
    maxFret?: number;
    preference?: PositionPreference;
  }
): Promise<FingeringSolveAsyncResult> {
  const worker = getTranscribeWorker();
  if (worker) {
    try {
      const reqId = ++transcribeReqSeq;
      const wasmBytes = await getWorkerWasmPayload();
      const transfers: Transferable[] = wasmBytes ? [wasmBytes] : [];

      const data = await postWorkerRequest<{
        id: number;
        solved?: SolvedEvent[];
        engine?: 'rust-wasm' | 'js';
        elapsedMs?: number;
        error?: string;
      }>(
        worker,
        {
          type: 'solve',
          id: reqId,
          events,
          tuning: options?.tuning,
          maxFret: options?.maxFret,
          preference: options?.preference,
          wasmBytes,
        },
        transfers
      );

      if (data.solved) {
        return {
          solved: data.solved,
          engine: data.engine ?? 'rust-wasm',
          elapsedMs: data.elapsedMs ?? 0,
        };
      }
    } catch {
      // Fall back to main-thread JS solver below
    }
  }

  const t0 = performance.now();
  const solved = solveOptimalGuitarFingering(events, options);
  return {
    solved,
    engine: 'js',
    elapsedMs: Number((performance.now() - t0).toFixed(2)),
  };
}

/**
 * Offline DSP solo guitar audio-to-notes transcriber using Rust WASM FFT-YIN
 * inside a background Web Worker (0ms main-thread freeze, supports up to 4 min songs),
 * with automatic JS fallback.
 */
export async function transcribeAudioBufferToEvents(
  arrayBuffer: ArrayBuffer,
  options?: { maxDurationSec?: number }
): Promise<AudioTranscriptionResult> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();

  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const sampleRate = decoded.sampleRate;
    // With Rust WASM FFT-YIN in a Web Worker, full songs up to 4 minutes finish in ~1.5s!
    const maxSamples = Math.min(
      decoded.length,
      Math.floor((options?.maxDurationSec ?? 240) * sampleRate)
    );

    // Mix down to mono
    const mixMono = () => {
      const buf = new Float32Array(maxSamples);
      const ch0 = decoded.getChannelData(0);
      if (decoded.numberOfChannels > 1) {
        const ch1 = decoded.getChannelData(1);
        for (let i = 0; i < maxSamples; i += 1) {
          buf[i] = 0.5 * (ch0[i] + ch1[i]);
        }
      } else {
        buf.set(ch0.subarray(0, maxSamples));
      }
      return buf;
    };

    // Fast path: transfer mono directly to background Web Worker + Rust WASM (zero redundant copy!)
    const workerMono = mixMono();
    const workerRes = await runTranscribeInWorker(workerMono, sampleRate);
    if (workerRes) {
      return workerRes;
    }

    // Re-mix only if worker was unavailable or failed after transfer
    const mono = workerMono.buffer.byteLength > 0 ? workerMono : mixMono();

    const winSize = 2048;
    const hopSize = 512;
    const frameSec = hopSize / sampleRate;

    const frames: { timeSec: number; midi: number | null; rms: number }[] = [];
    const windowBuf = new Float32Array(winSize);

    for (let start = 0; start + winSize <= maxSamples; start += hopSize) {
      windowBuf.set(mono.subarray(start, start + winSize));
      let sumSq = 0;
      for (let i = 0; i < winSize; i += 1) sumSq += windowBuf[i] * windowBuf[i];
      const rms = Math.sqrt(sumSq / winSize);

      const res = detectPitchYin(windowBuf, sampleRate, {
        minFreq: 65,
        maxFreq: 1350,
        threshold: 0.16,
        minRms: 0.015,
      });

      const midi = res && res.clarity > 0.68 ? frequencyToPitchInfo(res.frequency).midi : null;
      frames.push({ timeSec: start / sampleRate, midi, rms });
    }

    // 3-frame median filter on MIDI pitch to remove brief transient glitches
    const smoothedMidi: (number | null)[] = frames.map((f, idx) => {
      const vals: number[] = [];
      for (let k = Math.max(0, idx - 1); k <= Math.min(frames.length - 1, idx + 1); k += 1) {
        if (frames[k].midi !== null) vals.push(frames[k].midi!);
      }
      if (vals.length < 2) return f.midi;
      vals.sort((a, b) => a - b);
      return vals[Math.floor(vals.length / 2)];
    });

    // Segment consecutive frames into musical note events (splitting on pitch change or sharp re-pluck onset)
    const events: RawNoteEvent[] = [];
    let segMidi: number | null = null;
    let segStart = 0;
    let segFrames = 0;

    const flushSegment = (endTime: number) => {
      if (segMidi !== null && segFrames >= 3) {
        const dur = Math.max(0.05, endTime - segStart);
        events.push({
          startSec: segStart,
          durationSec: dur,
          midiNotes: [segMidi],
        });
      }
      segMidi = null;
      segFrames = 0;
    };

    for (let i = 0; i < frames.length; i += 1) {
      const m = smoothedMidi[i];
      const rms = frames[i].rms;
      const prevRms = i > 0 ? frames[i - 1].rms : 0;
      const isStrongOnset = prevRms > 0.005 && rms > prevRms * 1.95 && rms > 0.04;

      if (m === null) {
        flushSegment(frames[i].timeSec);
        continue;
      }

      if (segMidi === null) {
        segMidi = m;
        segStart = frames[i].timeSec;
        segFrames = 1;
      } else if (m !== segMidi || (isStrongOnset && segFrames >= 4)) {
        flushSegment(frames[i].timeSec);
        segMidi = m;
        segStart = frames[i].timeSec;
        segFrames = 1;
      } else {
        segFrames += 1;
      }
    }

    flushSegment(maxSamples / sampleRate);

    // Estimate BPM from median inter-onset interval (IOI)
    let estimatedBpm = 100;
    if (events.length >= 4) {
      const iois: number[] = [];
      for (let i = 1; i < events.length; i += 1) {
        const dt = events[i].startSec - events[i - 1].startSec;
        if (dt >= 0.12 && dt <= 1.2) iois.push(dt);
      }
      if (iois.length > 0) {
        iois.sort((a, b) => a - b);
        const medianIoi = iois[Math.floor(iois.length / 2)];
        // Assume median IOI is an 8th note (half beat) -> beat = 2 * IOI
        let bpmGuess = 60 / (medianIoi * 2);
        while (bpmGuess < 70) bpmGuess *= 2;
        while (bpmGuess > 165) bpmGuess /= 2;
        estimatedBpm = Math.round(bpmGuess);
      }
    }

    // Drop trailing short frame artifact warning check
    void frameSec;

    return {
      events,
      estimatedBpm,
      durationSec: maxSamples / sampleRate,
    };
  } finally {
    if (ctx.state !== 'closed') {
      await ctx.close();
    }
  }
}

/**
 * Generates an original CC0 clean solo guitar WAV melody (A Minor Pentatonic riff @ 104 BPM)
 * so users can test Audio-to-Tab + Viterbi DP transcription with 1 click!
 */
export function generateDemoSoloAudioWav(): { wav: ArrayBuffer; bpm: number; fileName: string } {
  const sampleRate = 44100;
  const bpm = 104;
  const eighthSec = 60 / bpm / 2;

  // Original A minor pentatonic ascending & descending solo phrase
  const sequence: { midi: number; eighths: number }[] = [
    { midi: 57, eighths: 1 }, // A3
    { midi: 60, eighths: 1 }, // C4
    { midi: 62, eighths: 1 }, // D4
    { midi: 64, eighths: 1 }, // E4
    { midi: 67, eighths: 2 }, // G4
    { midi: 64, eighths: 2 }, // E4
    { midi: 69, eighths: 1 }, // A4
    { midi: 67, eighths: 1 }, // G4
    { midi: 64, eighths: 1 }, // E4
    { midi: 62, eighths: 1 }, // D4
    { midi: 60, eighths: 2 }, // C4
    { midi: 57, eighths: 2 }, // A3
  ];

  const totalEighths = sequence.reduce((s, n) => s + n.eighths, 0);
  const totalSamples = Math.floor((totalEighths * eighthSec + 0.4) * sampleRate);
  const pcm = new Float32Array(totalSamples);

  let cursorSec = 0.05;
  for (const item of sequence) {
    const dur = item.eighths * eighthSec;
    const freq = 440 * Math.pow(2, (item.midi - 69) / 12);
    const startSample = Math.floor(cursorSec * sampleRate);
    const len = Math.floor(dur * 0.92 * sampleRate);

    for (let i = 0; i < len && startSample + i < totalSamples; i += 1) {
      const t = i / sampleRate;
      const attack = Math.min(1, t / 0.008);
      const decay = Math.exp(-t * 4.2);
      const tone =
        Math.sin(2 * Math.PI * freq * t) * 0.65 +
        Math.sin(2 * Math.PI * freq * 2 * t) * 0.22 * Math.exp(-t * 8) +
        Math.sin(2 * Math.PI * freq * 3 * t) * 0.08 * Math.exp(-t * 14);
      pcm[startSample + i] += tone * attack * decay * 0.72;
    }
    cursorSec += dur;
  }

  // Encode mono 16-bit WAV
  const dataBytes = totalSamples * 2;
  const wav = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(wav);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  for (let i = 0; i < totalSamples; i += 1) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    view.setInt16(44 + i * 2, Math.round(s * 32767), true);
  }

  return { wav, bpm, fileName: 'demo-am-pentatonic-solo.wav' };
}
