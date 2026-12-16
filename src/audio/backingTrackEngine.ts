import { fetchDspWasmBytes } from '@/audio/dspWasmLoader';
import { WSOLA_WORKLET_CODE } from '@/audio/wsolaWorkletCode';

export type DspEngineKind = 'rust-wasm' | 'js';

export interface DecodedBackingMeta {
  durationMs: number;
  sampleRate: number;
  channels: number;
  /** Normalized amplitude peaks (0..1) for waveform canvas rendering */
  peaks: number[];
  dspEngine: DspEngineKind;
}

/**
 * Manages a dedicated Web Audio WSOLA AudioWorkletNode for synchronized
 * backing track playback with pitch-preserving time-stretching and
 * independent semitone pitch shifting.
 */
export class BackingTrackEngine {
  private ctx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private gainNode: GainNode | null = null;
  private workletReady = false;
  private workletBlobUrl: string | null = null;
  private dspEngine: DspEngineKind = 'js';
  private loadSeq = 0;
  private pendingLoadResolvers = new Map<number, (peaks: number[]) => void>();

  private sampleRate = 44100;
  private durationMs = 0;
  private loaded = false;

  private offsetMs = 0;
  private syncRatio = 1.0;
  private tempoRate = 1.0;
  private pitchSemitones = 0;
  private volume = 0.85;
  private enabled = true;

  private async ensureAudioGraph(): Promise<AudioContext> {
    if (this.ctx && this.workletReady && this.workletNode && this.gainNode) {
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      return this.ctx;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioCtx();
    }

    if (!this.workletReady) {
      const blob = new Blob([WSOLA_WORKLET_CODE], { type: 'application/javascript' });
      this.workletBlobUrl = URL.createObjectURL(blob);
      await this.ctx.audioWorklet.addModule(this.workletBlobUrl);
      const node = new AudioWorkletNode(this.ctx, 'wsola-backing-processor', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      this.workletNode = node;
      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this.enabled ? this.volume : 0;
      node.connect(this.gainNode);
      this.gainNode.connect(this.ctx.destination);

      // Instantiate Rust SIMD128 WASM inside AudioWorklet before loading audio
      const wasmBytes = await fetchDspWasmBytes();
      await new Promise<void>((resolve) => {
        let readyResolved = false;
        const finishReady = () => {
          if (!readyResolved) {
            readyResolved = true;
            resolve();
          }
        };
        const timeout = window.setTimeout(() => {
          this.dspEngine = 'js';
          finishReady();
        }, 2000);
        node.port.onmessage = (
          evt: MessageEvent<{
            type?: string;
            engine?: DspEngineKind;
            loadId?: number;
            peaks?: number[];
          }>
        ) => {
          if (evt.data?.type === 'wasm-ready') {
            window.clearTimeout(timeout);
            this.dspEngine = evt.data.engine === 'rust-wasm' ? 'rust-wasm' : 'js';
            finishReady();
          } else if (evt.data?.type === 'loaded' && typeof evt.data.loadId === 'number') {
            const resolver = this.pendingLoadResolvers.get(evt.data.loadId);
            if (resolver) {
              this.pendingLoadResolvers.delete(evt.data.loadId);
              resolver(evt.data.peaks ?? []);
            }
          }
        };
        if (wasmBytes) {
          node.port.postMessage({ type: 'init-wasm', wasmBytes }, [wasmBytes]);
        } else {
          node.port.postMessage({ type: 'init-wasm', wasmBytes: null });
        }
      });

      this.workletReady = true;
    }

    return this.ctx;
  }

  async loadAudioBufferData(arrayBuffer: ArrayBuffer): Promise<DecodedBackingMeta> {
    const ctx = await this.ensureAudioGraph();
    // decodeAudioData detaches the passed buffer, so slice a fresh copy
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));

    const left = new Float32Array(decoded.getChannelData(0));
    const right =
      decoded.numberOfChannels > 1
        ? new Float32Array(decoded.getChannelData(1))
        : new Float32Array(left);

    this.sampleRate = decoded.sampleRate;
    this.durationMs = decoded.duration * 1000;
    this.loaded = true;

    const loadId = ++this.loadSeq;
    const peaksPromise = new Promise<number[]>((resolve) => {
      const fallbackTimer = window.setTimeout(() => {
        if (this.pendingLoadResolvers.has(loadId)) {
          this.pendingLoadResolvers.delete(loadId);
          resolve([]);
        }
      }, 4000);
      this.pendingLoadResolvers.set(loadId, (p) => {
        window.clearTimeout(fallbackTimer);
        resolve(p);
      });
    });

    this.workletNode?.port.postMessage(
      {
        type: 'load',
        loadId,
        left,
        right,
        sampleRate: decoded.sampleRate,
      },
      [left.buffer, right.buffer]
    );

    const peaks = await peaksPromise;
    this.pushParams();

    return {
      durationMs: this.durationMs,
      sampleRate: decoded.sampleRate,
      channels: decoded.numberOfChannels,
      peaks,
      dspEngine: this.dspEngine,
    };
  }

  unload(): void {
    this.loaded = false;
    this.durationMs = 0;
    this.workletNode?.port.postMessage({ type: 'unload' });
  }

  private scoreTimeToAudioSample(scoreTimeMs: number): number {
    const audioTimeMs = scoreTimeMs * this.syncRatio + this.offsetMs;
    return (audioTimeMs / 1000) * this.sampleRate;
  }

  private pushParams(): void {
    if (!this.workletNode) return;
    const effectiveTempo = this.tempoRate * this.syncRatio;
    const pitchRatio = Math.pow(2, this.pitchSemitones / 12);
    this.workletNode.port.postMessage({
      type: 'params',
      tempoRate: effectiveTempo,
      pitchRatio,
    });
  }

  setConfig(cfg: {
    offsetMs?: number;
    syncRatio?: number;
    tempoRate?: number;
    pitchSemitones?: number;
    volume?: number;
    enabled?: boolean;
  }): void {
    if (cfg.offsetMs !== undefined) this.offsetMs = cfg.offsetMs;
    if (cfg.syncRatio !== undefined) this.syncRatio = cfg.syncRatio;
    if (cfg.tempoRate !== undefined) this.tempoRate = cfg.tempoRate;
    if (cfg.pitchSemitones !== undefined) this.pitchSemitones = cfg.pitchSemitones;
    if (cfg.volume !== undefined) this.volume = cfg.volume;
    if (cfg.enabled !== undefined) this.enabled = cfg.enabled;

    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setTargetAtTime(
        this.enabled ? this.volume : 0,
        this.ctx.currentTime,
        0.02
      );
    }

    this.pushParams();
  }

  async playAtScoreTime(scoreTimeMs: number): Promise<void> {
    if (!this.loaded || !this.workletNode) return;
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    this.pushParams();
    this.workletNode.port.postMessage({
      type: 'play',
      samplePos: this.scoreTimeToAudioSample(scoreTimeMs),
    });
  }

  pause(): void {
    this.workletNode?.port.postMessage({ type: 'pause' });
  }

  seekToScoreTime(scoreTimeMs: number): void {
    if (!this.loaded || !this.workletNode) return;
    this.workletNode.port.postMessage({
      type: 'seek',
      samplePos: this.scoreTimeToAudioSample(scoreTimeMs),
    });
  }

  syncToScoreTime(scoreTimeMs: number): void {
    if (!this.loaded || !this.workletNode) return;
    this.workletNode.port.postMessage({
      type: 'sync',
      samplePos: this.scoreTimeToAudioSample(scoreTimeMs),
      // Soft PLL tracks drifts between 40ms and 400ms silently without dropping audio;
      // only hard jumps (seek / section jump / A-B loop wrap >= 400ms) trigger click-free crossfade!
      hardJumpSamples: Math.round(0.4 * this.sampleRate),
    });
  }

  isLoaded(): boolean {
    return this.loaded;
  }

  destroy(): void {
    this.unload();
    this.workletNode?.disconnect();
    this.gainNode?.disconnect();
    if (this.workletBlobUrl) {
      URL.revokeObjectURL(this.workletBlobUrl);
      this.workletBlobUrl = null;
    }
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.ctx = null;
    this.workletNode = null;
    this.gainNode = null;
    this.workletReady = false;
  }
}

/**
 * Generates an original CC0 stereo WAV drum + bass groove backing track synced
 * to the active score's BPM and total bar count, allowing instant 1-click demo
 * testing of WSOLA slow-down, pitch-shifting, and waveform alignment.
 */
export function generateSyntheticGrooveWav(options: {
  bpm: number;
  bars: number;
  beatsPerBar?: number;
  rootMidi?: number;
}): ArrayBuffer {
  const sampleRate = 44100;
  const bpm = Math.max(40, Math.min(240, options.bpm || 100));
  const bars = Math.max(4, Math.min(64, options.bars || 8));
  const beatsPerBar = options.beatsPerBar ?? 4;
  const rootMidi = options.rootMidi ?? 33; // A1 bass root

  const beatSec = 60 / bpm;
  const totalSec = bars * beatsPerBar * beatSec + 0.5;
  const totalSamples = Math.floor(totalSec * sampleRate);

  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  // Simple deterministic LCG noise for crisp snare/hi-hat
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  const addKick = (startSample: number) => {
    const len = Math.floor(0.18 * sampleRate);
    for (let i = 0; i < len && startSample + i < totalSamples; i += 1) {
      const t = i / sampleRate;
      const freq = 52 + 110 * Math.exp(-t * 36);
      const env = Math.exp(-t * 16);
      const v = Math.sin(2 * Math.PI * freq * t) * env * 0.52;
      left[startSample + i] += v;
      right[startSample + i] += v;
    }
  };

  const addSnare = (startSample: number) => {
    const len = Math.floor(0.14 * sampleRate);
    for (let i = 0; i < len && startSample + i < totalSamples; i += 1) {
      const t = i / sampleRate;
      const body = Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 28) * 0.25;
      const snap = rand() * Math.exp(-t * 32) * 0.24;
      const v = body + snap;
      left[startSample + i] += v * 0.95;
      right[startSample + i] += v * 1.05;
    }
  };

  const addHiHat = (startSample: number, accent: number) => {
    const len = Math.floor(0.045 * sampleRate);
    let prev = 0;
    for (let i = 0; i < len && startSample + i < totalSamples; i += 1) {
      const t = i / sampleRate;
      const n = rand();
      const hp = n - prev * 0.85;
      prev = n;
      const v = hp * Math.exp(-t * 90) * 0.11 * accent;
      left[startSample + i] += v * 0.85;
      right[startSample + i] += v * 1.15;
    }
  };

  const addWarmPadAndBass = (startSample: number, durationSec: number, bassMidi: number) => {
    const len = Math.floor(durationSec * sampleRate);
    const bassFreq = 440 * Math.pow(2, (bassMidi - 69) / 12);
    const fifthFreq = 440 * Math.pow(2, (bassMidi + 19 - 69) / 12);
    const octFreq = 440 * Math.pow(2, (bassMidi + 24 - 69) / 12);

    for (let i = 0; i < len && startSample + i < totalSamples; i += 1) {
      const t = i / sampleRate;
      const attack = Math.min(1, t / 0.015);
      const decay = Math.exp(-t * 2.4);
      const bass =
        (Math.sin(2 * Math.PI * bassFreq * t) * 0.3 +
          Math.sin(2 * Math.PI * bassFreq * 2 * t) * 0.09) *
        attack *
        decay;
      const padEnv = Math.min(1, t / 0.06) * Math.exp(-t * 1.2);
      const padL = Math.sin(2 * Math.PI * fifthFreq * t) * padEnv * 0.07;
      const padR = Math.sin(2 * Math.PI * octFreq * t) * padEnv * 0.07;
      left[startSample + i] += bass + padL;
      right[startSample + i] += bass + padR;
    }
  };

  // Musical bass root progression across bars (e.g., I - V - vi - IV or Blues I-IV-V)
  const offsets = [0, 0, 5, 5, 7, 0, 5, 0];

  for (let bar = 0; bar < bars; bar += 1) {
    const barRoot = rootMidi + offsets[bar % offsets.length];
    for (let beat = 0; beat < beatsPerBar; beat += 1) {
      const beatStart = Math.floor((bar * beatsPerBar + beat) * beatSec * sampleRate);
      if (beat === 0 || (beatsPerBar === 4 && beat === 2)) {
        addKick(beatStart);
      }
      if ((beatsPerBar === 4 && (beat === 1 || beat === 3)) || (beatsPerBar === 3 && beat === 2)) {
        addSnare(beatStart);
      }
      addHiHat(beatStart, beat === 0 ? 1.2 : 0.9);
      const eighthStart = Math.floor((bar * beatsPerBar + beat + 0.5) * beatSec * sampleRate);
      addHiHat(eighthStart, 0.55);

      if (beat === 0) {
        addWarmPadAndBass(beatStart, beatSec * 1.9, barRoot);
      } else if (beatsPerBar === 4 && beat === 2) {
        addWarmPadAndBass(beatStart, beatSec * 1.6, barRoot + 7);
      }
    }
  }

  // Encode stereo 16-bit PCM WAV
  const dataBytes = totalSamples * 4;
  const wav = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(wav);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 2, true); // Stereo
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let pos = 44;
  for (let i = 0; i < totalSamples; i += 1) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(pos, Math.round(l * 32767), true);
    view.setInt16(pos + 2, Math.round(r * 32767), true);
    pos += 4;
  }

  return wav;
}
