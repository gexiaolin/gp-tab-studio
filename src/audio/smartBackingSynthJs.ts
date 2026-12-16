import type { BackingStyleId } from '@/types/tab';

export type ResolvedBackingStyle = Exclude<BackingStyleId, 'auto'>;

export interface ChordSlice {
  /** Relative offset inside the bar (0..1) */
  startFrac: number;
  /** Relative duration inside the bar (0..1) */
  durFrac: number;
  /** Sounding bass MIDI note (already includes Capo & tuning), normalized to bass range */
  bassMidi: number;
  /** Sounding triad/interval offsets from bass pitch class */
  quality: 'major' | 'minor' | 'open';
}

export interface AccompanimentBarPlan {
  playbackBarIndex: number;
  physicalBarIndex: number;
  startSec: number;
  endSec: number;
  bpm: number;
  timeSigNumerator: number;
  timeSigDenominator: number;
  /** True for rest-only or pickup-only bars (e.g., beat 1-3 rest, beat 4 pickup) */
  isSilentOrPickup: boolean;
  /** Section flavor used to drive arrangement dynamics */
  sectionRole: 'intro' | 'verse' | 'chorus' | 'outro';
  /** Dynamic energy level 0.3..1.0 */
  energy: number;
  /** One or two harmonic slices (full-bar or half-bar) */
  chords: ChordSlice[];
  isFinalBar: boolean;
  isPhraseEnd: boolean;
}

export interface ScoreAccompanimentBlueprint {
  title: string;
  baseBpm: number;
  totalDurationSec: number;
  hasBuiltInDrums: boolean;
  hasBuiltInBass: boolean;
  bars: AccompanimentBarPlan[];
}

export function recommendBackingStyle(blueprint: ScoreAccompanimentBlueprint): ResolvedBackingStyle {
  const firstBar = blueprint.bars[0];
  const isTriple = firstBar && (firstBar.timeSigNumerator === 3 || firstBar.timeSigNumerator === 6);
  if (blueprint.hasBuiltInDrums) {
    return 'ambient-strings';
  }
  if (isTriple || blueprint.baseBpm <= 88) {
    return 'ballad-cajon';
  }
  if (blueprint.baseBpm <= 118) {
    return 'folk-rimshot';
  }
  return 'pop-rock';
}

function midiToFreq(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

/**
 * Pure JS fallback synthesizer matching the Rust WASM DSP arrangement.
 * Zero dependency on alphaTab so Web Workers stay tiny (~10 KB).
 */
export function renderSmartAccompanimentWav(
  blueprint: ScoreAccompanimentBlueprint,
  requestedStyle: BackingStyleId = 'auto'
): { wav: ArrayBuffer; resolvedStyle: ResolvedBackingStyle } {
  const resolvedStyle: ResolvedBackingStyle =
    requestedStyle === 'auto' ? recommendBackingStyle(blueprint) : requestedStyle;

  const sampleRate = 44100;
  const tailSec = 2.4;
  const totalSec = Math.max(2, blueprint.totalDurationSec + tailSec);
  const totalSamples = Math.floor(totalSec * sampleRate);

  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);
  const verbSendL = new Float32Array(totalSamples);
  const verbSendR = new Float32Array(totalSamples);

  let seed = 42079;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  const addCajonBass = (startSample: number, vel: number) => {
    const len = Math.floor(0.24 * sampleRate);
    let phase1 = 0;
    let phase2 = 0;
    let lpNoise = 0;
    for (let i = 0; i < len && startSample + i < totalSamples; i += 1) {
      const idx = startSample + i;
      if (idx < 0) continue;
      const t = i / sampleRate;
      const f1 = 66 + 48 * Math.exp(-t * 38);
      const f2 = 175 + 40 * Math.exp(-t * 45);
      phase1 += (2 * Math.PI * f1) / sampleRate;
      phase2 += (2 * Math.PI * f2) / sampleRate;
      const attack = Math.min(1, t / 0.004);
      const body = Math.sin(phase1) * Math.exp(-t * 14) * 0.42;
      const wood = Math.sin(phase2) * Math.exp(-t * 28) * 0.14;
      lpNoise = lpNoise * 0.88 + rand() * 0.12;
      const palm = lpNoise * Math.exp(-t * 70) * 0.16;
      const v = (body + wood + palm) * attack * vel;
      left[idx] += v * 0.98;
      right[idx] += v * 1.02;
      verbSendL[idx] += v * 0.14;
      verbSendR[idx] += v * 0.14;
    }
  };

  const addWoodRimOrSlap = (startSample: number, vel: number, isRimshot: boolean) => {
    const len = Math.floor((isRimshot ? 0.095 : 0.12) * sampleRate);
    let p1 = 0;
    let p2 = 0;
    let bpPrev1 = 0;
    let bpPrev2 = 0;
    const f1 = isRimshot ? 520 : 340;
    const f2 = isRimshot ? 1480 : 920;
    for (let i = 0; i < len && startSample + i < totalSamples; i += 1) {
      const idx = startSample + i;
      if (idx < 0) continue;
      const t = i / sampleRate;
      p1 += (2 * Math.PI * f1) / sampleRate;
      p2 += (2 * Math.PI * f2) / sampleRate;
      const raw = rand();
      const hp = raw - bpPrev1 * 0.72;
      bpPrev1 = raw;
      bpPrev2 = bpPrev2 * 0.45 + hp * 0.55;
      const envTone = Math.exp(-t * (isRimshot ? 48 : 34));
      const envSnap = Math.exp(-t * (isRimshot ? 65 : 38));
      const v =
        (Math.sin(p1) * 0.22 * envTone +
          Math.sin(p2) * 0.11 * Math.exp(-t * 75) +
          bpPrev2 * (isRimshot ? 0.14 : 0.22) * envSnap) *
        vel;
      left[idx] += v * 0.92;
      right[idx] += v * 1.08;
      verbSendL[idx] += v * 0.28;
      verbSendR[idx] += v * 0.34;
    }
  };

  const addShaker = (startSample: number, vel: number, durSec = 0.055) => {
    const len = Math.floor(durSec * sampleRate);
    let hpState = 0;
    let lpState = 0;
    let prevIn = 0;
    for (let i = 0; i < len && startSample + i < totalSamples; i += 1) {
      const idx = startSample + i;
      if (idx < 0) continue;
      const frac = i / len;
      const n = rand();
      hpState = 0.62 * (hpState + n - prevIn);
      prevIn = n;
      lpState = lpState * 0.32 + hpState * 0.68;
      const env = Math.sin(Math.PI * frac) * Math.pow(1 - frac, 0.7);
      const v = lpState * env * 0.11 * vel;
      left[idx] += v * 0.85;
      right[idx] += v * 1.15;
      verbSendL[idx] += v * 0.22;
      verbSendR[idx] += v * 0.26;
    }
  };

  const addAcousticKick = (startSample: number, vel: number) => {
    const len = Math.floor(0.24 * sampleRate);
    let phase = 0;
    let clickLp = 0;
    for (let i = 0; i < len && startSample + i < totalSamples; i += 1) {
      const idx = startSample + i;
      if (idx < 0) continue;
      const t = i / sampleRate;
      const freq = 48 + 92 * Math.exp(-t * 42);
      phase += (2 * Math.PI * freq) / sampleRate;
      const body = Math.sin(phase) * Math.exp(-t * 14.5) * 0.54;
      clickLp = clickLp * 0.65 + rand() * 0.35;
      const beater = clickLp * Math.exp(-t * 140) * 0.12;
      const v = (body + beater) * vel;
      left[idx] += v;
      right[idx] += v;
      verbSendL[idx] += v * 0.1;
      verbSendR[idx] += v * 0.1;
    }
  };

  const addStudioSnare = (startSample: number, vel: number) => {
    const len = Math.floor(0.19 * sampleRate);
    let p1 = 0;
    let p2 = 0;
    let hp = 0;
    let prev = 0;
    let lp = 0;
    for (let i = 0; i < len && startSample + i < totalSamples; i += 1) {
      const idx = startSample + i;
      if (idx < 0) continue;
      const t = i / sampleRate;
      p1 += (2 * Math.PI * (182 + 28 * Math.exp(-t * 45))) / sampleRate;
      p2 += (2 * Math.PI * 335) / sampleRate;
      const n = rand();
      hp = 0.78 * (hp + n - prev);
      prev = n;
      lp = lp * 0.38 + hp * 0.62;
      const shell = (Math.sin(p1) * 0.24 + Math.sin(p2) * 0.08) * Math.exp(-t * 24);
      const wires = lp * Math.exp(-t * 18) * 0.28;
      const v = (shell + wires) * vel;
      left[idx] += v * 0.96;
      right[idx] += v * 1.04;
      verbSendL[idx] += v * 0.38;
      verbSendR[idx] += v * 0.42;
    }
  };

  const addSoftCymbalShimmer = (startSample: number, vel: number, durSec = 1.6) => {
    const len = Math.floor(durSec * sampleRate);
    let hp = 0;
    let prev = 0;
    let lp = 0;
    for (let i = 0; i < len && startSample + i < totalSamples; i += 1) {
      const idx = startSample + i;
      if (idx < 0) continue;
      const t = i / sampleRate;
      const n = rand();
      hp = 0.82 * (hp + n - prev);
      prev = n;
      lp = lp * 0.25 + hp * 0.75;
      const env = Math.min(1, t / 0.018) * Math.exp(-t * 2.4);
      const v = lp * env * 0.085 * vel;
      left[idx] += v * 1.12;
      right[idx] += v * 0.88;
      verbSendL[idx] += v * 0.45;
      verbSendR[idx] += v * 0.5;
    }
  };

  const addWarmBassNote = (startSample: number, durSec: number, bassMidi: number, vel: number) => {
    const f0 = midiToFreq(bassMidi);
    const len = Math.floor(Math.min(durSec + 0.12, 4.5) * sampleRate);
    let p1 = 0;
    let p2 = 0;
    let p3 = 0;
    for (let i = 0; i < len && startSample + i < totalSamples; i += 1) {
      const idx = startSample + i;
      if (idx < 0) continue;
      const t = i / sampleRate;
      p1 += (2 * Math.PI * f0) / sampleRate;
      p2 += (2 * Math.PI * f0 * 2) / sampleRate;
      p3 += (2 * Math.PI * f0 * 3) / sampleRate;
      const attack = Math.min(1, t / 0.018);
      const release = t > durSec ? Math.max(0, 1 - (t - durSec) / 0.12) : 1;
      const sig =
        (Math.sin(p1) * 0.3 * Math.exp(-t * 1.15) +
          Math.sin(p2) * 0.11 * Math.exp(-t * 3.4) +
          Math.sin(p3) * 0.035 * Math.exp(-t * 6.0)) *
        attack *
        release *
        vel;
      left[idx] += sig;
      right[idx] += sig;
    }
  };

  const addWarmStringPad = (
    startSample: number,
    durSec: number,
    bassMidi: number,
    quality: 'major' | 'minor' | 'open',
    vel: number
  ) => {
    const rootMid = bassMidi + 12;
    const intervals =
      quality === 'minor' ? [0, 3, 7, 12] : quality === 'major' ? [0, 4, 7, 12] : [0, 7, 12];
    const freqs = intervals.map((iv) => midiToFreq(rootMid + iv));
    const attackSec = Math.min(0.24, durSec * 0.28);
    const releaseSec = Math.min(0.38, durSec * 0.35);
    const totalLen = Math.floor((durSec + releaseSec) * sampleRate);
    const phasesL = new Float64Array(freqs.length);
    const phasesR = new Float64Array(freqs.length);

    for (let i = 0; i < totalLen && startSample + i < totalSamples; i += 1) {
      const idx = startSample + i;
      if (idx < 0) continue;
      const t = i / sampleRate;
      const envIn = Math.min(1, t / Math.max(0.02, attackSec));
      const envOut = t > durSec ? Math.max(0, 1 - (t - durSec) / Math.max(0.03, releaseSec)) : 1;
      const env = envIn * envOut * vel;
      let sL = 0;
      let sR = 0;
      for (let k = 0; k < freqs.length; k += 1) {
        const f = freqs[k];
        phasesL[k] += (2 * Math.PI * f * 0.9983) / sampleRate;
        phasesR[k] += (2 * Math.PI * f * 1.0017) / sampleRate;
        const w = k === 0 ? 0.34 : 0.24;
        sL += (Math.sin(phasesL[k]) + 0.14 * Math.sin(phasesL[k] * 2)) * w;
        sR += (Math.sin(phasesR[k]) + 0.14 * Math.sin(phasesR[k] * 2)) * w;
      }
      const outL = sL * env * 0.09;
      const outR = sR * env * 0.09;
      left[idx] += outL;
      right[idx] += outR;
      verbSendL[idx] += outL * 0.55;
      verbSendR[idx] += outR * 0.55;
    }
  };

  const humanJitter = () => Math.round(rand() * 0.004 * sampleRate);

  for (const bar of blueprint.bars) {
    if (bar.isSilentOrPickup) continue;
    const barDurSec = Math.max(0.4, bar.endSec - bar.startSec);
    const numBeats = Math.max(2, bar.timeSigNumerator);
    const beatDurSec = barDurSec / numBeats;
    const isIntro = bar.sectionRole === 'intro';
    const isOutro = bar.sectionRole === 'outro';
    const isChorus = bar.sectionRole === 'chorus';
    const dyn = bar.energy;

    for (const chord of bar.chords) {
      const cStartSec = bar.startSec + chord.startFrac * barDurSec;
      const cDurSec = Math.max(0.25, chord.durFrac * barDurSec);
      const cStartSample = Math.floor(cStartSec * sampleRate);
      const bassGain = blueprint.hasBuiltInBass ? 0.22 : isIntro ? 0.62 : isChorus ? 0.88 : 0.75;
      const padGain =
        resolvedStyle === 'ambient-strings'
          ? isChorus
            ? 0.95
            : 0.78
          : resolvedStyle === 'ballad-cajon'
            ? isChorus
              ? 0.75
              : 0.56
            : isChorus
              ? 0.55
              : 0.38;

      if (bar.isFinalBar) {
        addWarmBassNote(cStartSample, cDurSec + 1.1, chord.bassMidi, bassGain * 0.85);
        addWarmStringPad(cStartSample, cDurSec + 1.2, chord.bassMidi, chord.quality, padGain * 0.9);
      } else {
        addWarmBassNote(cStartSample, cDurSec * 0.94, chord.bassMidi, bassGain);
        if (resolvedStyle === 'pop-rock' && chord.durFrac >= 0.9 && numBeats === 4) {
          addWarmBassNote(Math.floor((cStartSec + beatDurSec * 2.5) * sampleRate), beatDurSec * 0.7, chord.bassMidi, bassGain * 0.65);
          addWarmBassNote(Math.floor((cStartSec + beatDurSec * 3.5) * sampleRate), beatDurSec * 0.45, chord.bassMidi + 7, bassGain * 0.55);
        }
        addWarmStringPad(cStartSample, cDurSec * 0.96, chord.bassMidi, chord.quality, padGain);
      }
    }

    if (resolvedStyle === 'ambient-strings') continue;

    if (bar.isFinalBar) {
      const endStart = Math.floor(bar.startSec * sampleRate);
      if (resolvedStyle === 'pop-rock') addAcousticKick(endStart, 0.75);
      else addCajonBass(endStart, 0.65);
      addSoftCymbalShimmer(endStart, 0.7, 1.8);
      continue;
    }

    if (isIntro && resolvedStyle !== 'pop-rock') {
      if (bar.isPhraseEnd) {
        for (let b = 0; b < numBeats; b += 1) {
          addShaker(Math.floor((bar.startSec + b * beatDurSec) * sampleRate) + humanJitter(), 0.35 + b * 0.08, 0.065);
        }
      }
      continue;
    }

    const drumScale = isOutro ? 0.52 : isChorus ? 0.95 : 0.74;

    if (resolvedStyle === 'ballad-cajon') {
      if (numBeats === 3) {
        addCajonBass(Math.floor(bar.startSec * sampleRate), 0.78 * drumScale);
        addShaker(Math.floor((bar.startSec + beatDurSec) * sampleRate) + humanJitter(), 0.55 * drumScale);
        addShaker(Math.floor((bar.startSec + beatDurSec * 2) * sampleRate) + humanJitter(), 0.45 * drumScale);
        if (isChorus) addWoodRimOrSlap(Math.floor((bar.startSec + beatDurSec * 2) * sampleRate) + humanJitter(), 0.32 * drumScale, true);
      } else {
        addCajonBass(Math.floor(bar.startSec * sampleRate), 0.82 * drumScale);
        if (!isOutro) addWoodRimOrSlap(Math.floor((bar.startSec + beatDurSec) * sampleRate) + humanJitter(), (isChorus ? 0.48 : 0.28) * drumScale, true);
        if (isChorus) addCajonBass(Math.floor((bar.startSec + beatDurSec * 2.5) * sampleRate) + humanJitter(), 0.52 * drumScale);
        else addCajonBass(Math.floor((bar.startSec + beatDurSec * 2) * sampleRate) + humanJitter(), 0.46 * drumScale);
        addWoodRimOrSlap(Math.floor((bar.startSec + beatDurSec * 3) * sampleRate) + humanJitter(), (isChorus ? 0.52 : 0.34) * drumScale, !isChorus);
        for (let b = 0; b < numBeats; b += 1) {
          addShaker(Math.floor((bar.startSec + b * beatDurSec) * sampleRate) + humanJitter(), (b === 0 || b === 2 ? 0.58 : 0.42) * drumScale, 0.055);
          addShaker(Math.floor((bar.startSec + (b + 0.5) * beatDurSec) * sampleRate) + humanJitter(), 0.28 * drumScale, 0.042);
        }
        if (bar.isPhraseEnd && !isOutro) addCajonBass(Math.floor((bar.startSec + beatDurSec * 3.75) * sampleRate), 0.42 * drumScale);
      }
    } else if (resolvedStyle === 'folk-rimshot') {
      addAcousticKick(Math.floor(bar.startSec * sampleRate), 0.72 * drumScale);
      if (numBeats === 3) {
        addWoodRimOrSlap(Math.floor((bar.startSec + beatDurSec) * sampleRate) + humanJitter(), 0.45 * drumScale, true);
        addWoodRimOrSlap(Math.floor((bar.startSec + beatDurSec * 2) * sampleRate) + humanJitter(), 0.36 * drumScale, true);
      } else {
        addWoodRimOrSlap(Math.floor((bar.startSec + beatDurSec) * sampleRate) + humanJitter(), 0.52 * drumScale, true);
        addAcousticKick(Math.floor((bar.startSec + beatDurSec * 2.5) * sampleRate) + humanJitter(), 0.55 * drumScale);
        addWoodRimOrSlap(Math.floor((bar.startSec + beatDurSec * 3) * sampleRate) + humanJitter(), 0.58 * drumScale, true);
      }
      for (let b = 0; b < numBeats; b += 1) {
        addShaker(Math.floor((bar.startSec + b * beatDurSec) * sampleRate) + humanJitter(), 0.62 * drumScale, 0.045);
        addShaker(Math.floor((bar.startSec + (b + 0.5) * beatDurSec) * sampleRate) + humanJitter(), 0.34 * drumScale, 0.038);
      }
      if (bar.isPhraseEnd && isChorus) addSoftCymbalShimmer(Math.floor(bar.startSec * sampleRate), 0.45, 0.9);
    } else {
      const rockScale = dyn * 0.9;
      addAcousticKick(Math.floor(bar.startSec * sampleRate), 0.92 * rockScale);
      if (numBeats === 3) {
        addStudioSnare(Math.floor((bar.startSec + beatDurSec * 2) * sampleRate) + humanJitter(), 0.75 * rockScale);
      } else {
        addStudioSnare(Math.floor((bar.startSec + beatDurSec) * sampleRate) + humanJitter(), 0.82 * rockScale);
        addAcousticKick(Math.floor((bar.startSec + beatDurSec * 2) * sampleRate) + humanJitter(), 0.8 * rockScale);
        if (isChorus) addAcousticKick(Math.floor((bar.startSec + beatDurSec * 2.5) * sampleRate) + humanJitter(), 0.62 * rockScale);
        addStudioSnare(Math.floor((bar.startSec + beatDurSec * 3) * sampleRate) + humanJitter(), 0.86 * rockScale);
        if (bar.isPhraseEnd && !isOutro) {
          addStudioSnare(Math.floor((bar.startSec + beatDurSec * 3.5) * sampleRate), 0.55 * rockScale);
          addStudioSnare(Math.floor((bar.startSec + beatDurSec * 3.75) * sampleRate), 0.68 * rockScale);
        }
      }
      for (let b = 0; b < numBeats; b += 1) {
        addShaker(Math.floor((bar.startSec + b * beatDurSec) * sampleRate) + humanJitter(), 0.85 * rockScale, 0.036);
        addShaker(Math.floor((bar.startSec + (b + 0.5) * beatDurSec) * sampleRate) + humanJitter(), 0.5 * rockScale, 0.03);
      }
      if (isChorus && bar.playbackBarIndex % 4 === 0) addSoftCymbalShimmer(Math.floor(bar.startSec * sampleRate), 0.62, 1.2);
    }
  }

  const tapDelaysL = [751, 1087, 1489, 2027];
  const tapDelaysR = [823, 1171, 1579, 2141];
  const tapGains = [0.22, 0.16, 0.12, 0.09];
  for (let t = 0; t < tapDelaysL.length; t += 1) {
    const dL = tapDelaysL[t];
    const dR = tapDelaysR[t];
    const g = tapGains[t];
    const bufL = new Float32Array(dL);
    const bufR = new Float32Array(dR);
    let lpL = 0;
    let lpR = 0;
    let ptrL = 0;
    let ptrR = 0;
    for (let i = 0; i < totalSamples; i += 1) {
      lpL = lpL * 0.45 + bufL[ptrL] * 0.55;
      lpR = lpR * 0.45 + bufR[ptrR] * 0.55;
      bufL[ptrL] = verbSendL[i] + lpL * 0.42;
      bufR[ptrR] = verbSendR[i] + lpR * 0.42;
      left[i] += lpL * g;
      right[i] += lpR * g;
      ptrL = (ptrL + 1) % dL;
      ptrR = (ptrR + 1) % dR;
    }
  }

  let peak = 0.001;
  for (let i = 0; i < totalSamples; i += 1) {
    const a = Math.max(Math.abs(left[i]), Math.abs(right[i]));
    if (a > peak) peak = a;
  }
  const normGain = Math.min(1.05, 0.82 / peak);

  const dataBytes = totalSamples * 4;
  const wav = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(wav);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let pos = 44;
  for (let i = 0; i < totalSamples; i += 1) {
    view.setInt16(pos, Math.round(Math.tanh(left[i] * normGain) * 32767), true);
    view.setInt16(pos + 2, Math.round(Math.tanh(right[i] * normGain) * 32767), true);
    pos += 4;
  }

  return { wav, resolvedStyle };
}
