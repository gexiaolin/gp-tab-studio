export type AmpChannel = 'clean' | 'crunch' | 'lead';
export type CabPresetId = 'twin-1x12' | 'vintage-4x12' | 'metal-4x12' | 'custom';
export type DelaySubdivision = '1/4' | '1/8d' | '1/8' | '1/16';

export interface PedalboardConfig {
  // Overdrive stompbox
  overdriveEnabled: boolean;
  overdriveDrive: number; // 0..1
  overdriveTone: number; // 0..1
  // Amp head
  ampEnabled: boolean;
  ampChannel: AmpChannel;
  ampGain: number; // 0..1
  ampBass: number; // -12..+12 dB
  ampMid: number; // -12..+12 dB
  ampTreble: number; // -12..+12 dB
  ampMaster: number; // 0..1.5
  // Cabinet IR
  cabEnabled: boolean;
  cabPreset: CabPresetId;
  customIrName: string;
  // BPM-Synced Stereo Delay
  delayEnabled: boolean;
  delaySyncBpm: boolean;
  delaySubdivision: DelaySubdivision;
  delayManualMs: number; // 60..1000
  delayFeedback: number; // 0..0.85
  delayMix: number; // 0..0.85
  // Studio Reverb
  reverbEnabled: boolean;
  reverbMix: number; // 0..0.85
}

export interface TonePreset {
  id: string;
  nameZh: string;
  nameEn: string;
  config: Partial<PedalboardConfig>;
}

export const DEFAULT_PEDALBOARD_CONFIG: PedalboardConfig = {
  overdriveEnabled: false,
  overdriveDrive: 0.45,
  overdriveTone: 0.55,
  ampEnabled: true,
  ampChannel: 'crunch',
  ampGain: 0.5,
  ampBass: 2,
  ampMid: 1,
  ampTreble: 2,
  ampMaster: 0.85,
  cabEnabled: true,
  cabPreset: 'vintage-4x12',
  customIrName: '',
  delayEnabled: true,
  delaySyncBpm: true,
  delaySubdivision: '1/8d',
  delayManualMs: 360,
  delayFeedback: 0.36,
  delayMix: 0.28,
  reverbEnabled: true,
  reverbMix: 0.24,
};

export const TONE_PRESETS: TonePreset[] = [
  {
    id: 'shimmer-clean',
    nameZh: '清亮晶莹 Clean',
    nameEn: 'Shimmer Clean',
    config: {
      overdriveEnabled: false,
      ampChannel: 'clean',
      ampGain: 0.25,
      ampBass: 1,
      ampMid: -1,
      ampTreble: 4,
      cabPreset: 'twin-1x12',
      delayEnabled: true,
      delaySyncBpm: true,
      delaySubdivision: '1/8d',
      delayFeedback: 0.35,
      delayMix: 0.32,
      reverbEnabled: true,
      reverbMix: 0.34,
    },
  },
  {
    id: 'texas-blues',
    nameZh: '德州蓝调过载',
    nameEn: 'Texas Blues Crunch',
    config: {
      overdriveEnabled: true,
      overdriveDrive: 0.52,
      overdriveTone: 0.6,
      ampChannel: 'crunch',
      ampGain: 0.45,
      ampBass: 2,
      ampMid: 3,
      ampTreble: 2,
      cabPreset: 'twin-1x12',
      delayEnabled: false,
      reverbEnabled: true,
      reverbMix: 0.22,
    },
  },
  {
    id: 'classic-rock-lead',
    nameZh: '经典摇滚 Solo',
    nameEn: 'Classic Rock Lead',
    config: {
      overdriveEnabled: true,
      overdriveDrive: 0.65,
      overdriveTone: 0.58,
      ampChannel: 'crunch',
      ampGain: 0.72,
      ampBass: 3,
      ampMid: 4,
      ampTreble: 2,
      cabPreset: 'vintage-4x12',
      delayEnabled: true,
      delaySyncBpm: true,
      delaySubdivision: '1/4',
      delayFeedback: 0.38,
      delayMix: 0.3,
      reverbEnabled: true,
      reverbMix: 0.24,
    },
  },
  {
    id: 'modern-metal',
    nameZh: '现代高增益失真',
    nameEn: 'Modern High-Gain',
    config: {
      overdriveEnabled: true,
      overdriveDrive: 0.35,
      overdriveTone: 0.72,
      ampChannel: 'lead',
      ampGain: 0.85,
      ampBass: 4,
      ampMid: -2,
      ampTreble: 4,
      cabPreset: 'metal-4x12',
      delayEnabled: false,
      reverbEnabled: true,
      reverbMix: 0.12,
    },
  },
  {
    id: 'ambient-post-rock',
    nameZh: '氛围后摇空间系',
    nameEn: 'Ambient Post-Rock',
    config: {
      overdriveEnabled: false,
      ampChannel: 'clean',
      ampGain: 0.3,
      ampBass: 1,
      ampMid: 0,
      ampTreble: 3,
      cabPreset: 'twin-1x12',
      delayEnabled: true,
      delaySyncBpm: true,
      delaySubdivision: '1/8d',
      delayFeedback: 0.55,
      delayMix: 0.48,
      reverbEnabled: true,
      reverbMix: 0.58,
    },
  },
];

export function computeSyncedDelaySec(effectiveBpm: number, sub: DelaySubdivision): number {
  const bpm = Math.max(30, Math.min(260, effectiveBpm || 100));
  const quarter = 60 / bpm;
  let sec = quarter;
  if (sub === '1/8d') sec = quarter * 0.75;
  else if (sub === '1/8') sec = quarter * 0.5;
  else if (sub === '1/16') sec = quarter * 0.25;
  return Math.max(0.04, Math.min(1.8, sec));
}

function makeTubeCurve(amount: number, asymmetric = false): Float32Array<ArrayBuffer> {
  const samples = 2048;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const k = Math.max(1, amount);
  for (let i = 0; i < samples; i += 1) {
    const x = (i * 2) / samples - 1;
    if (asymmetric && x < 0) {
      curve[i] = Math.tanh(x * k * 0.82);
    } else {
      curve[i] = Math.tanh(x * k);
    }
  }
  return curve;
}

/**
 * Generates an acoustic-matched synthetic guitar cabinet impulse response
 * (modeling speaker cone resonance, low-end roll-off, and high-frequency fizz cut).
 */
function buildSyntheticCabinetIr(ctx: AudioContext, preset: Exclude<CabPresetId, 'custom'>): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * 0.028); // 28ms speaker cabinet IR
  const buffer = ctx.createBuffer(2, length, sampleRate);

  const l = buffer.getChannelData(0);
  const r = buffer.getChannelData(1);

  const resFreq = preset === 'twin-1x12' ? 140 : preset === 'vintage-4x12' ? 115 : 98;
  const midBumpFreq = preset === 'twin-1x12' ? 2400 : preset === 'vintage-4x12' ? 1700 : 2800;
  const damping = preset === 'twin-1x12' ? 165 : preset === 'vintage-4x12' ? 190 : 220;

  let lpL = 0;
  let lpR = 0;
  const lpAlpha = preset === 'twin-1x12' ? 0.42 : preset === 'vintage-4x12' ? 0.34 : 0.38;

  for (let i = 0; i < length; i += 1) {
    const t = i / sampleRate;
    const env = Math.exp(-t * damping);
    const dirac = i === 0 ? 0.65 : i === 1 ? -0.18 : 0;
    const body =
      Math.sin(2 * Math.PI * resFreq * t) * 0.24 * env +
      Math.sin(2 * Math.PI * midBumpFreq * t) * 0.16 * Math.exp(-t * (damping * 1.8)) +
      Math.sin(2 * Math.PI * (resFreq * 3.1) * t) * 0.09 * env;

    // Gentle early cab reflection for stereo width
    const reflL = i === Math.floor(sampleRate * 0.0021) ? 0.16 : 0;
    const reflR = i === Math.floor(sampleRate * 0.0028) ? -0.15 : 0;

    const rawL = dirac + body + reflL;
    const rawR = dirac + body * 0.96 + reflR;

    lpL = lpL + lpAlpha * (rawL - lpL);
    lpR = lpR + lpAlpha * (rawR - lpR);

    l[i] = lpL;
    r[i] = lpR;
  }

  return buffer;
}

/** Generates a lush algorithmic stereo hall reverb impulse response */
function buildStudioReverbIr(ctx: AudioContext): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * 1.9);
  const buffer = ctx.createBuffer(2, length, sampleRate);
  let seed = 424242;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let ch = 0; ch < 2; ch += 1) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i += 1) {
      const t = i / sampleRate;
      const env = Math.pow(1 - i / length, 2.6) * Math.exp(-t * 1.7);
      const n = rand() * env;
      lp = lp + 0.28 * (n - lp);
      data[i] = lp * 0.55;
    }
  }
  return buffer;
}

/**
 * Complete real-time Guitar Pedalboard & Amp Simulator Web Audio engine.
 * Supports live audio interface / mic monitoring AND a built-in DI test riff
 * so users can audition all pedals, cab IRs, and BPM-synced delay with 1 click.
 */
export class GuitarAmpEngine {
  private ctx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;

  private inputNode: GainNode | null = null;
  private odShaper: WaveShaperNode | null = null;
  private odToneFilter: BiquadFilterNode | null = null;
  private odWetGain: GainNode | null = null;
  private odDryGain: GainNode | null = null;

  private ampPreGain: GainNode | null = null;
  private ampShaper: WaveShaperNode | null = null;
  private eqBass: BiquadFilterNode | null = null;
  private eqMid: BiquadFilterNode | null = null;
  private eqTreble: BiquadFilterNode | null = null;
  private ampMasterGain: GainNode | null = null;
  private ampWetGain: GainNode | null = null;
  private ampDryGain: GainNode | null = null;

  private cabConvolver: ConvolverNode | null = null;
  private cabPostLowpass: BiquadFilterNode | null = null;
  private cabWetGain: GainNode | null = null;
  private cabDryGain: GainNode | null = null;
  private customIrBuffer: AudioBuffer | null = null;
  private lastCabPreset: CabPresetId | null = null;

  private delayNodeL: DelayNode | null = null;
  private delayNodeR: DelayNode | null = null;
  private delayFeedbackGain: GainNode | null = null;
  private delayWetGain: GainNode | null = null;

  private reverbWetGain: GainNode | null = null;
  private meterAnalyser: AnalyserNode | null = null;
  private meterBuf = new Float32Array(512);

  private config: PedalboardConfig = { ...DEFAULT_PEDALBOARD_CONFIG };
  private effectiveBpm = 100;
  private testRiffTimer: number | null = null;
  private testRiffStep = 0;

  private async ensureGraph(): Promise<AudioContext> {
    if (this.ctx && this.ctx.state !== 'closed' && this.inputNode) {
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      return this.ctx;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx({ latencyHint: 'interactive' });
    this.ctx = ctx;

    // 0. Input Bus
    const inputNode = ctx.createGain();
    inputNode.gain.value = 1.0;
    this.inputNode = inputNode;

    // 1. Overdrive (Tube Screamer style mid-hump + asymmetric soft clip)
    const odPreFilter = ctx.createBiquadFilter();
    odPreFilter.type = 'peaking';
    odPreFilter.frequency.value = 720;
    odPreFilter.Q.value = 1.2;
    odPreFilter.gain.value = 5.5;

    const odShaper = ctx.createWaveShaper();
    odShaper.oversample = '4x';

    const odToneFilter = ctx.createBiquadFilter();
    odToneFilter.type = 'lowpass';
    odToneFilter.frequency.value = 3800;

    const odWetGain = ctx.createGain();
    const odDryGain = ctx.createGain();
    const odOutNode = ctx.createGain();

    inputNode.connect(odPreFilter);
    odPreFilter.connect(odShaper);
    odShaper.connect(odToneFilter);
    odToneFilter.connect(odWetGain);
    odWetGain.connect(odOutNode);

    inputNode.connect(odDryGain);
    odDryGain.connect(odOutNode);

    this.odShaper = odShaper;
    this.odToneFilter = odToneFilter;
    this.odWetGain = odWetGain;
    this.odDryGain = odDryGain;

    // 2. Amp Head (Pre-HPF + WaveShaper + 3-Band EQ + Master)
    const ampHighPass = ctx.createBiquadFilter();
    ampHighPass.type = 'highpass';
    ampHighPass.frequency.value = 75;

    const ampPreGain = ctx.createGain();
    const ampShaper = ctx.createWaveShaper();
    ampShaper.oversample = '4x';

    const eqBass = ctx.createBiquadFilter();
    eqBass.type = 'lowshelf';
    eqBass.frequency.value = 115;

    const eqMid = ctx.createBiquadFilter();
    eqMid.type = 'peaking';
    eqMid.frequency.value = 780;
    eqMid.Q.value = 1.0;

    const eqTreble = ctx.createBiquadFilter();
    eqTreble.type = 'highshelf';
    eqTreble.frequency.value = 3100;

    const ampMasterGain = ctx.createGain();
    const ampWetGain = ctx.createGain();
    const ampDryGain = ctx.createGain();
    const ampOutNode = ctx.createGain();

    odOutNode.connect(ampHighPass);
    ampHighPass.connect(ampPreGain);
    ampPreGain.connect(ampShaper);
    ampShaper.connect(eqBass);
    eqBass.connect(eqMid);
    eqMid.connect(eqTreble);
    eqTreble.connect(ampMasterGain);
    ampMasterGain.connect(ampWetGain);
    ampWetGain.connect(ampOutNode);

    odOutNode.connect(ampDryGain);
    ampDryGain.connect(ampOutNode);

    this.ampPreGain = ampPreGain;
    this.ampShaper = ampShaper;
    this.eqBass = eqBass;
    this.eqMid = eqMid;
    this.eqTreble = eqTreble;
    this.ampMasterGain = ampMasterGain;
    this.ampWetGain = ampWetGain;
    this.ampDryGain = ampDryGain;

    // 3. Cabinet IR Convolver + Fizz Tamer
    const cabConvolver = ctx.createConvolver();
    const cabPostLowpass = ctx.createBiquadFilter();
    cabPostLowpass.type = 'lowpass';
    cabPostLowpass.frequency.value = 5800;

    const cabWetGain = ctx.createGain();
    const cabDryGain = ctx.createGain();
    const cabOutNode = ctx.createGain();

    ampOutNode.connect(cabConvolver);
    cabConvolver.connect(cabPostLowpass);
    cabPostLowpass.connect(cabWetGain);
    cabWetGain.connect(cabOutNode);

    ampOutNode.connect(cabDryGain);
    cabDryGain.connect(cabOutNode);

    this.cabConvolver = cabConvolver;
    this.cabPostLowpass = cabPostLowpass;
    this.cabWetGain = cabWetGain;
    this.cabDryGain = cabDryGain;

    // 4. Stereo BPM-Synced Delay
    const delayNodeL = ctx.createDelay(2.0);
    const delayNodeR = ctx.createDelay(2.0);
    const delayDampFilter = ctx.createBiquadFilter();
    delayDampFilter.type = 'lowpass';
    delayDampFilter.frequency.value = 3400;
    const delayFeedbackGain = ctx.createGain();
    const delayWetGain = ctx.createGain();
    const delayMerger = ctx.createChannelMerger(2);
    const delayOutNode = ctx.createGain();

    // Dry path straight through
    cabOutNode.connect(delayOutNode);

    // Wet stereo echo loop
    cabOutNode.connect(delayNodeL);
    delayNodeL.connect(delayDampFilter);
    delayDampFilter.connect(delayFeedbackGain);
    delayFeedbackGain.connect(delayNodeL);
    delayDampFilter.connect(delayNodeR);

    delayDampFilter.connect(delayMerger, 0, 0);
    delayNodeR.connect(delayMerger, 0, 1);
    delayMerger.connect(delayWetGain);
    delayWetGain.connect(delayOutNode);

    this.delayNodeL = delayNodeL;
    this.delayNodeR = delayNodeR;
    this.delayFeedbackGain = delayFeedbackGain;
    this.delayWetGain = delayWetGain;

    // 5. Studio Hall Reverb
    const reverbConvolver = ctx.createConvolver();
    reverbConvolver.buffer = buildStudioReverbIr(ctx);
    const reverbWetGain = ctx.createGain();

    // 6. Master Safety Limiter + Level Meter
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -4;
    limiter.knee.value = 8;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.12;

    const meterAnalyser = ctx.createAnalyser();
    meterAnalyser.fftSize = 512;

    delayOutNode.connect(limiter);
    delayOutNode.connect(reverbConvolver);
    reverbConvolver.connect(reverbWetGain);
    reverbWetGain.connect(limiter);

    limiter.connect(meterAnalyser);
    meterAnalyser.connect(ctx.destination);

    this.reverbWetGain = reverbWetGain;
    this.meterAnalyser = meterAnalyser;

    this.applyParameters();
    return ctx;
  }

  applyParameters(nextConfig?: PedalboardConfig, nextBpm?: number): void {
    if (nextConfig) this.config = { ...nextConfig };
    if (nextBpm !== undefined && nextBpm > 0) this.effectiveBpm = nextBpm;
    if (!this.ctx) return;

    const now = this.ctx.currentTime;
    const cfg = this.config;

    // 1. Overdrive
    if (this.odShaper && this.odToneFilter && this.odWetGain && this.odDryGain) {
      this.odShaper.curve = makeTubeCurve(2.2 + cfg.overdriveDrive * 10, true);
      this.odToneFilter.frequency.setTargetAtTime(1600 + cfg.overdriveTone * 4400, now, 0.02);
      this.odWetGain.gain.setTargetAtTime(cfg.overdriveEnabled ? 0.95 : 0, now, 0.015);
      this.odDryGain.gain.setTargetAtTime(cfg.overdriveEnabled ? 0 : 1.0, now, 0.015);
    }

    // 2. Amp Head
    if (
      this.ampPreGain &&
      this.ampShaper &&
      this.eqBass &&
      this.eqMid &&
      this.eqTreble &&
      this.ampMasterGain &&
      this.ampWetGain &&
      this.ampDryGain
    ) {
      const channelMult =
        cfg.ampChannel === 'clean' ? 1.5 : cfg.ampChannel === 'crunch' ? 6.5 : 18.0;
      const preGain =
        cfg.ampChannel === 'clean'
          ? 0.8 + cfg.ampGain * 1.4
          : cfg.ampChannel === 'crunch'
            ? 1.4 + cfg.ampGain * 4.5
            : 2.5 + cfg.ampGain * 8.5;

      this.ampPreGain.gain.setTargetAtTime(preGain, now, 0.02);
      this.ampShaper.curve = makeTubeCurve(channelMult * (0.5 + cfg.ampGain), true);
      this.eqBass.gain.setTargetAtTime(cfg.ampBass, now, 0.02);
      this.eqMid.gain.setTargetAtTime(cfg.ampMid, now, 0.02);
      this.eqTreble.gain.setTargetAtTime(cfg.ampTreble, now, 0.02);

      // Auto-level compensation so High-Gain isn't 10x louder than Clean
      const channelComp =
        cfg.ampChannel === 'clean' ? 0.95 : cfg.ampChannel === 'crunch' ? 0.58 : 0.42;
      this.ampMasterGain.gain.setTargetAtTime(cfg.ampMaster * channelComp, now, 0.02);
      this.ampWetGain.gain.setTargetAtTime(cfg.ampEnabled ? 1.0 : 0, now, 0.015);
      this.ampDryGain.gain.setTargetAtTime(cfg.ampEnabled ? 0 : 1.0, now, 0.015);
    }

    // 3. Cabinet IR
    if (this.cabConvolver && this.cabWetGain && this.cabDryGain && this.cabPostLowpass) {
      if (this.lastCabPreset !== cfg.cabPreset) {
        if (cfg.cabPreset === 'custom' && this.customIrBuffer) {
          this.cabConvolver.buffer = this.customIrBuffer;
        } else {
          const synthPreset = cfg.cabPreset === 'custom' ? 'vintage-4x12' : cfg.cabPreset;
          this.cabConvolver.buffer = buildSyntheticCabinetIr(this.ctx, synthPreset);
        }
        this.lastCabPreset = cfg.cabPreset;
      }
      this.cabPostLowpass.frequency.setTargetAtTime(
        cfg.cabPreset === 'twin-1x12' ? 6800 : cfg.cabPreset === 'metal-4x12' ? 5600 : 5200,
        now,
        0.02
      );
      this.cabWetGain.gain.setTargetAtTime(cfg.cabEnabled ? 1.35 : 0, now, 0.015);
      this.cabDryGain.gain.setTargetAtTime(cfg.cabEnabled ? 0 : 1.0, now, 0.015);
    }

    // 4. BPM-Synced Stereo Delay
    if (this.delayNodeL && this.delayNodeR && this.delayFeedbackGain && this.delayWetGain) {
      const delaySec = cfg.delaySyncBpm
        ? computeSyncedDelaySec(this.effectiveBpm, cfg.delaySubdivision)
        : Math.max(0.05, Math.min(1.5, cfg.delayManualMs / 1000));
      this.delayNodeL.delayTime.setTargetAtTime(delaySec, now, 0.04);
      // Slight stereo ping-pong offset on right channel
      this.delayNodeR.delayTime.setTargetAtTime(Math.min(1.8, delaySec * 0.5), now, 0.04);
      this.delayFeedbackGain.gain.setTargetAtTime(
        cfg.delayEnabled ? cfg.delayFeedback : 0,
        now,
        0.02
      );
      this.delayWetGain.gain.setTargetAtTime(cfg.delayEnabled ? cfg.delayMix : 0, now, 0.02);
    }

    // 5. Studio Reverb
    if (this.reverbWetGain) {
      this.reverbWetGain.gain.setTargetAtTime(cfg.reverbEnabled ? cfg.reverbMix : 0, now, 0.02);
    }
  }

  async loadCustomCabinetIr(arrayBuffer: ArrayBuffer): Promise<void> {
    const ctx = await this.ensureGraph();
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    this.customIrBuffer = decoded;
    this.lastCabPreset = null; // Force convolver refresh
    this.config.cabPreset = 'custom';
    this.config.cabEnabled = true;
    this.applyParameters();
  }

  async startLiveInput(): Promise<void> {
    const ctx = await this.ensureGraph();
    this.stopLiveInput();

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    this.micStream = stream;
    const source = ctx.createMediaStreamSource(stream);
    source.connect(this.inputNode!);
    this.micSource = source;
  }

  stopLiveInput(): void {
    if (this.micSource) {
      this.micSource.disconnect();
      this.micSource = null;
    }
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) track.stop();
      this.micStream = null;
    }
  }

  /**
   * Feeds a realistic clean DI electric guitar riff into the front of the amp chain
   * so users can audition all pedals, amp channels, Cab IRs, and BPM-synced Delay immediately!
   */
  async startTestRiff(): Promise<void> {
    const ctx = await this.ensureGraph();
    this.stopTestRiff();
    this.testRiffStep = 0;

    // A minor blues-rock riff (MIDI pitches)
    const riffMidis = [45, 48, 50, 52, 55, 52, 57, 55, 52, 50, 48, 45, 43, 45, 45, 52];

    const pluckDiNote = (midi: number) => {
      if (!this.ctx || !this.inputNode) return;
      const now = this.ctx.currentTime;
      const freq = 440 * Math.pow(2, (midi - 69) / 12);

      // Rich sawtooth + triangle DI pickup simulation
      const osc1 = this.ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.setValueAtTime(freq, now);

      const osc2 = this.ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(freq * 2, now);

      const pickupFilter = this.ctx.createBiquadFilter();
      pickupFilter.type = 'lowpass';
      pickupFilter.frequency.setValueAtTime(Math.min(4800, freq * 8), now);
      pickupFilter.frequency.exponentialRampToValueAtTime(Math.max(480, freq * 2.5), now + 0.35);

      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.28, now + 0.006);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.48);

      const osc2Gain = this.ctx.createGain();
      osc2Gain.gain.value = 0.25;

      osc1.connect(pickupFilter);
      osc2.connect(osc2Gain);
      osc2Gain.connect(pickupFilter);
      pickupFilter.connect(env);
      env.connect(this.inputNode);

      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 0.5);
      osc2.stop(now + 0.5);
    };

    const scheduleStep = () => {
      const midi = riffMidis[this.testRiffStep % riffMidis.length];
      this.testRiffStep += 1;
      pluckDiNote(midi);
      const eighthMs = Math.max(120, Math.round((60 / Math.max(40, this.effectiveBpm) / 2) * 1000));
      this.testRiffTimer = window.setTimeout(scheduleStep, eighthMs);
    };

    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    scheduleStep();
  }

  stopTestRiff(): void {
    if (this.testRiffTimer !== null) {
      window.clearTimeout(this.testRiffTimer);
      this.testRiffTimer = null;
    }
  }

  getOutputLevel(): number {
    if (!this.meterAnalyser) return 0;
    this.meterAnalyser.getFloatTimeDomainData(this.meterBuf);
    let sumSq = 0;
    for (let i = 0; i < this.meterBuf.length; i += 1) {
      sumSq += this.meterBuf[i] * this.meterBuf[i];
    }
    const rms = Math.sqrt(sumSq / this.meterBuf.length);
    return Math.min(1, rms * 3.2);
  }

  destroy(): void {
    this.stopTestRiff();
    this.stopLiveInput();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.ctx = null;
    this.inputNode = null;
    this.odShaper = null;
    this.odToneFilter = null;
    this.odWetGain = null;
    this.odDryGain = null;
    this.ampPreGain = null;
    this.ampShaper = null;
    this.eqBass = null;
    this.eqMid = null;
    this.eqTreble = null;
    this.ampMasterGain = null;
    this.ampWetGain = null;
    this.ampDryGain = null;
    this.cabConvolver = null;
    this.cabPostLowpass = null;
    this.cabWetGain = null;
    this.cabDryGain = null;
    this.delayNodeL = null;
    this.delayNodeR = null;
    this.delayFeedbackGain = null;
    this.delayWetGain = null;
    this.reverbWetGain = null;
    this.meterAnalyser = null;
    this.lastCabPreset = null;
  }
}
