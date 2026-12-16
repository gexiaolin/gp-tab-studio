import { midi, Settings, type model } from '@coderline/alphatab';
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

/** Normalize any pitch class to a warm bass register (C2=36 .. B2=47, or E1=28..D#2 if preferred) */
function toWarmBassMidi(rawMidi: number): number {
  const pc = ((rawMidi % 12) + 12) % 12;
  // Place in E1 (28) .. D#2 (39) or C2 (36) .. B2 (47): C2..B2 (36..47) is clean on laptop & headphones!
  // Put E..B at 40..47 (E2..B2) and C..D# at 36..39 (C2..D#2) — very warm and audible on all speakers
  return 36 + pc;
}

function classifySectionRole(
  sectionText: string | null,
  playbackIdx: number,
  totalBars: number
): 'intro' | 'verse' | 'chorus' | 'outro' {
  const lower = (sectionText ?? '').toLowerCase();
  if (lower.includes('intro') || lower.includes('前奏') || lower.includes('引子')) return 'intro';
  if (
    lower.includes('outro') ||
    lower.includes('coda') ||
    lower.includes('ending') ||
    lower.includes('尾声') ||
    lower.includes('尾奏')
  ) {
    return 'outro';
  }
  if (
    lower.includes('chorus') ||
    lower.includes('solo') ||
    lower.includes('bridge') ||
    lower.includes('副歌') ||
    lower.includes('高潮')
  ) {
    return 'chorus';
  }
  if (lower.includes('verse') || lower.includes('theme') || lower.includes('主歌') || lower.includes('主题')) {
    return 'verse';
  }

  // Fallback arc when score has no explicit section markers
  if (totalBars >= 12) {
    if (playbackIdx < 2) return 'intro';
    if (playbackIdx >= totalBars - 2) return 'outro';
    const ratio = playbackIdx / totalBars;
    if (ratio >= 0.45 && ratio <= 0.78) return 'chorus';
  }
  return 'verse';
}

function inferQuality(rootPc: number, pitchClasses: Set<number>): 'major' | 'minor' | 'open' {
  const hasMinor3 = pitchClasses.has((rootPc + 3) % 12);
  const hasMajor3 = pitchClasses.has((rootPc + 4) % 12);
  if (hasMinor3 && !hasMajor3) return 'minor';
  if (hasMajor3 && !hasMinor3) return 'major';
  return 'open';
}

interface BarNoteEvent {
  startTickInBar: number;
  midi: number;
}

function analyzePhysicalBar(
  score: model.Score,
  physicalBarIndex: number,
  barDurationTicks: number,
  timeSigNumerator: number,
  fallbackBassMidi: number
): {
  isSilentOrPickup: boolean;
  chords: ChordSlice[];
  noteDensity: number;
  lastBassMidi: number;
} {
  // Gather sounding notes across non-percussion tracks (preferring bass if present, plus guitars)
  const bassNotes: BarNoteEvent[] = [];
  const allMelodicNotes: BarNoteEvent[] = [];

  for (const track of score.tracks) {
    const staff = track.staves[0];
    if (!staff || staff.isPercussion) continue;
    const bar = staff.bars[physicalBarIndex];
    if (!bar) continue;

    const isBassTrack =
      (staff.tuning?.length === 4 && (staff.tuning[0] ?? 64) <= 50) ||
      /bass|贝斯/i.test(track.name || '');

    for (const voice of bar.voices) {
      if (voice.isEmpty) continue;
      for (const beat of voice.beats) {
        if (beat.isRest || beat.isEmpty || beat.notes.length === 0) continue;
        for (const note of beat.notes) {
          if (note.isDead || note.isTieDestination) continue;
          const val = note.realValue;
          if (!Number.isFinite(val) || val < 24 || val > 108) continue;
          const ev: BarNoteEvent = { startTickInBar: beat.playbackStart, midi: val };
          allMelodicNotes.push(ev);
          if (isBassTrack) bassNotes.push(ev);
        }
      }
    }
  }

  if (allMelodicNotes.length === 0) {
    return {
      isSilentOrPickup: true,
      chords: [
        {
          startFrac: 0,
          durFrac: 1,
          bassMidi: fallbackBassMidi,
          quality: 'open',
        },
      ],
      noteDensity: 0,
      lastBassMidi: fallbackBassMidi,
    };
  }

  const earliestTick = Math.min(...allMelodicNotes.map((n) => n.startTickInBar));
  // If more than half of the bar is silent before the very first note (e.g. Bar 1 beat-4 pickup), treat as pickup
  const isSilentOrPickup = earliestTick >= barDurationTicks * 0.48;

  const sourceForBass = bassNotes.length > 0 ? bassNotes : allMelodicNotes;
  const halfTick = barDurationTicks * 0.48;
  const allowHalfSplit = timeSigNumerator === 4 || timeSigNumerator === 2 || timeSigNumerator === 6;

  const h1BassPool = sourceForBass.filter((n) => n.startTickInBar < halfTick);
  const h2BassPool = sourceForBass.filter((n) => n.startTickInBar >= halfTick);
  const h1All = allMelodicNotes.filter((n) => n.startTickInBar < halfTick);
  const h2All = allMelodicNotes.filter((n) => n.startTickInBar >= halfTick);

  const pickRootForSlice = (pool: BarNoteEvent[], windowStart: number): number | null => {
    if (pool.length === 0) return null;
    // Prefer notes struck near the downbeat of the slice (first quarter-note beat)
    const downbeatNotes = pool.filter((n) => n.startTickInBar <= windowStart + 480);
    const candidates = downbeatNotes.length > 0 ? downbeatNotes : pool;
    return Math.min(...candidates.map((n) => n.midi));
  };

  const h1Raw = pickRootForSlice(h1BassPool, 0);
  const h2Raw = allowHalfSplit ? pickRootForSlice(h2BassPool, halfTick) : null;

  const allPcs = new Set(allMelodicNotes.map((n) => ((n.midi % 12) + 12) % 12));
  const h1Pcs = new Set(h1All.map((n) => ((n.midi % 12) + 12) % 12));
  const h2Pcs = new Set(h2All.map((n) => ((n.midi % 12) + 12) % 12));

  const root1Raw = h1Raw ?? h2Raw ?? fallbackBassMidi;
  const root1Bass = toWarmBassMidi(root1Raw);
  const root1Pc = root1Bass % 12;

  // Only split into 2 chords if Half 2 strikes a genuine bass note (<= MIDI 58, or within 7st of Half 1 bass)
  // with a different pitch class — prevents high melody notes on beat 3 from causing false chord jumps!
  const hasRealSecondBass =
    allowHalfSplit &&
    h2Raw !== null &&
    (h2Raw <= 58 || (h1Raw !== null && h2Raw <= h1Raw + 7)) &&
    ((h2Raw % 12) + 12) % 12 !== root1Pc;

  const chords: ChordSlice[] = [];
  if (hasRealSecondBass && h2Raw !== null) {
    const root2Bass = toWarmBassMidi(h2Raw);
    const root2Pc = root2Bass % 12;
    chords.push({
      startFrac: 0,
      durFrac: 0.5,
      bassMidi: root1Bass,
      quality: inferQuality(root1Pc, h1Pcs.size >= 2 ? h1Pcs : allPcs),
    });
    chords.push({
      startFrac: 0.5,
      durFrac: 0.5,
      bassMidi: root2Bass,
      quality: inferQuality(root2Pc, h2Pcs.size >= 2 ? h2Pcs : allPcs),
    });
  } else {
    chords.push({
      startFrac: 0,
      durFrac: 1.0,
      bassMidi: root1Bass,
      quality: inferQuality(root1Pc, allPcs),
    });
  }

  return {
    isSilentOrPickup,
    chords,
    noteDensity: Math.min(1, allMelodicNotes.length / 10),
    lastBassMidi: chords[chords.length - 1].bassMidi,
  };
}

/**
 * Extracts a millisecond-accurate playback timeline (including repeats, alternate endings,
 * tempo changes, time signatures, Capo-aware real pitches, and section dynamics) directly
 * from alphaTab's parsed Score model.
 */
export function extractAccompanimentBlueprint(score: model.Score): ScoreAccompanimentBlueprint {
  const settings = new Settings();
  const midiFile = new midi.MidiFile();
  const handler = new midi.AlphaSynthMidiFileHandler(midiFile);
  const gen = new midi.MidiFileGenerator(score, settings, handler);
  gen.generate();

  const hasBuiltInDrums = score.tracks.some((tr) => tr.staves[0]?.isPercussion);
  const hasBuiltInBass = score.tracks.some((tr) => {
    const st = tr.staves[0];
    return !st?.isPercussion && ((st?.tuning?.length === 4 && (st.tuning[0] ?? 64) <= 50) || /bass|贝斯/i.test(tr.name || ''));
  });

  const tickBars = gen.tickLookup.masterBars;
  const totalBars = tickBars.length;
  const baseBpm = Math.max(40, Math.min(240, score.tempo || 100));

  // Precompute active section text for every physical masterBar
  const physicalSectionText: (string | null)[] = [];
  let activeSection: string | null = null;
  for (let i = 0; i < score.masterBars.length; i += 1) {
    const sec = score.masterBars[i]?.section?.text?.trim();
    if (sec) activeSection = sec;
    physicalSectionText.push(activeSection);
  }

  const bars: AccompanimentBarPlan[] = [];
  let currentSec = 0;
  let currentTempo = baseBpm;
  let fallbackBassMidi = 45; // A2 default fallback

  for (let pIdx = 0; pIdx < totalBars; pIdx += 1) {
    const lookup = tickBars[pIdx];
    const mb = lookup.masterBar;
    const barStartTick = lookup.start;
    const barEndTick = lookup.end;
    const barTicks = Math.max(960, barEndTick - barStartTick);

    // Integrate exact duration in seconds across any intra-bar tempo changes
    const changes = [...(lookup.tempoChanges ?? [])].sort((a, b) => a.tick - b.tick);
    let cursorTick = barStartTick;
    let barDurSec = 0;
    let weightedBpmSum = 0;

    for (const ch of changes) {
      const clampedTick = Math.max(barStartTick, Math.min(barEndTick, ch.tick));
      if (clampedTick > cursorTick) {
        const dt = clampedTick - cursorTick;
        barDurSec += (dt / 960) * (60 / currentTempo);
        weightedBpmSum += dt * currentTempo;
        cursorTick = clampedTick;
      }
      if (ch.tempo > 0) {
        currentTempo = ch.tempo;
      }
    }
    if (barEndTick > cursorTick) {
      const dt = barEndTick - cursorTick;
      barDurSec += (dt / 960) * (60 / currentTempo);
      weightedBpmSum += dt * currentTempo;
    }

    const barBpm = Math.max(40, Math.min(240, weightedBpmSum / barTicks || currentTempo));
    const num = mb.timeSignatureNumerator || 4;
    const den = mb.timeSignatureDenominator || 4;

    const analysis = analyzePhysicalBar(score, mb.index, barTicks, num, fallbackBassMidi);
    fallbackBassMidi = analysis.lastBassMidi;

    const sectionRole = classifySectionRole(physicalSectionText[mb.index] ?? null, pIdx, totalBars);
    const baseEnergy =
      sectionRole === 'intro'
        ? 0.42
        : sectionRole === 'outro'
          ? 0.46
          : sectionRole === 'chorus'
            ? 0.92
            : 0.72;
    const energy = Math.max(0.32, Math.min(1.0, baseEnergy * 0.8 + analysis.noteDensity * 0.25));

    const startSec = currentSec;
    const endSec = currentSec + barDurSec;
    currentSec = endSec;

    // Cap at 8 minutes to keep browser memory comfortable on giant scores
    if (endSec > 480) break;

    const nextRole =
      pIdx + 1 < totalBars
        ? classifySectionRole(
            physicalSectionText[tickBars[pIdx + 1].masterBar.index] ?? null,
            pIdx + 1,
            totalBars
          )
        : 'outro';

    bars.push({
      playbackBarIndex: pIdx,
      physicalBarIndex: mb.index,
      startSec,
      endSec,
      bpm: barBpm,
      timeSigNumerator: num,
      timeSigDenominator: den,
      isSilentOrPickup: analysis.isSilentOrPickup,
      sectionRole,
      energy,
      chords: analysis.chords,
      isFinalBar: pIdx === totalBars - 1,
      isPhraseEnd: (pIdx + 1) % 4 === 0 || nextRole !== sectionRole,
    });
  }

  return {
    title: score.title?.trim() || 'Score',
    baseBpm,
    totalDurationSec: currentSec,
    hasBuiltInDrums,
    hasBuiltInBass,
    bars,
  };
}

/**
 * Fallback blueprint when no alphaTab Score object is accessible yet.
 */
export function buildFallbackBlueprint(bpm: number, barsCount: number): ScoreAccompanimentBlueprint {
  const safeBpm = Math.max(40, Math.min(240, bpm || 90));
  const safeBars = Math.max(4, Math.min(64, barsCount || 8));
  const barDur = 4 * (60 / safeBpm);
  const prog = [36, 43, 45, 41]; // C - G - Am - F
  const quals: ('major' | 'minor')[] = ['major', 'major', 'minor', 'major'];
  const bars: AccompanimentBarPlan[] = [];

  for (let i = 0; i < safeBars; i += 1) {
    bars.push({
      playbackBarIndex: i,
      physicalBarIndex: i,
      startSec: i * barDur,
      endSec: (i + 1) * barDur,
      bpm: safeBpm,
      timeSigNumerator: 4,
      timeSigDenominator: 4,
      isSilentOrPickup: false,
      sectionRole: i === 0 ? 'intro' : i === safeBars - 1 ? 'outro' : 'verse',
      energy: 0.72,
      chords: [{ startFrac: 0, durFrac: 1, bassMidi: prog[i % prog.length], quality: quals[i % quals.length] }],
      isFinalBar: i === safeBars - 1,
      isPhraseEnd: (i + 1) % 4 === 0,
    });
  }

  return {
    title: 'Score',
    baseBpm: safeBpm,
    totalDurationSec: safeBars * barDur,
    hasBuiltInDrums: false,
    hasBuiltInBass: false,
    bars,
  };
}

function midiToFreq(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

/**
 * Synthesizes a genuinely musical, in-tune, repeat-aligned, Capo-aware stereo WAV backing track
 * using phase-accumulated physical percussion models, warm acoustic bass, and stereo string pad.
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

  // Separate dry/drum/pad buses so we can put a warm natural room reverb on drums + pad
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);
  const verbSendL = new Float32Array(totalSamples);
  const verbSendR = new Float32Array(totalSamples);

  // Deterministic PRNG for organic noise & micro-humanization
  let seed = 42079;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  // --- PHYSICAL PERCUSSION SYNTHESIZERS (ALL PHASE-ACCUMULATED, ZERO LASER ARTIFACTS) ---

  /** Warm wooden Cajon bass thump (strict phase integration + resonant box body) */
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
      // Soft palm thud transient
      lpNoise = lpNoise * 0.88 + rand() * 0.12;
      const palm = lpNoise * Math.exp(-t * 70) * 0.16;

      const v = (body + wood + palm) * attack * vel;
      left[idx] += v * 0.98;
      right[idx] += v * 1.02;
      verbSendL[idx] += v * 0.14;
      verbSendR[idx] += v * 0.14;
    }
  };

  /** Organic wooden Cajon slap / cross-stick rimshot */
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

      // Simple bandpass noise for crisp wooden snare-wire buzz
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

  /** Silky acoustic shaker / soft brush pulse (smooth sinusoidal envelope, band-limited) */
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
      // High-pass around ~4.5kHz, gentle low-pass around ~10kHz -> silky sand shaker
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

  /** Punchy acoustic kick drum (Pop/Rock — strict phase integration!) */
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
      // Subtle warm beater transient
      clickLp = clickLp * 0.65 + rand() * 0.35;
      const beater = clickLp * Math.exp(-t * 140) * 0.12;
      const v = (body + beater) * vel;
      left[idx] += v;
      right[idx] += v;
      verbSendL[idx] += v * 0.1;
      verbSendR[idx] += v * 0.1;
    }
  };

  /** Natural studio snare (Pop/Rock — dual shell modes + filtered wires) */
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

  /** Soft brushed ride / final cymbal shimmer */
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

  // --- HARMONIC BASS & WARM STEREO STRING PAD ---

  /** Warm fingered upright/acoustic bass note */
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
      const decay1 = Math.exp(-t * 1.15);
      const decay2 = Math.exp(-t * 3.4);
      const decay3 = Math.exp(-t * 6.0);

      const sig =
        (Math.sin(p1) * 0.3 * decay1 +
          Math.sin(p2) * 0.11 * decay2 +
          Math.sin(p3) * 0.035 * decay3) *
        attack *
        release *
        vel;

      left[idx] += sig;
      right[idx] += sig;
    }
  };

  /** Lush, subtle stereo string pad voicing the bar's inferred chord */
  const addWarmStringPad = (
    startSample: number,
    durSec: number,
    bassMidi: number,
    quality: 'major' | 'minor' | 'open',
    vel: number
  ) => {
    const rootMid = bassMidi + 12; // C3..B3 range
    const intervals =
      quality === 'minor' ? [0, 3, 7, 12] : quality === 'major' ? [0, 4, 7, 12] : [0, 7, 12];
    const freqs = intervals.map((iv) => midiToFreq(rootMid + iv));

    const attackSec = Math.min(0.24, durSec * 0.28);
    const releaseSec = Math.min(0.38, durSec * 0.35);
    const totalLen = Math.floor((durSec + releaseSec) * sampleRate);

    const phasesL = new Float64Array(freqs.length);
    const phasesR = new Float64Array(freqs.length);
    // Subtle stereo chorus detune (±3 cents) for lush acoustic warmth
    const detuneL = 0.9983;
    const detuneR = 1.0017;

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
        phasesL[k] += (2 * Math.PI * f * detuneL) / sampleRate;
        phasesR[k] += (2 * Math.PI * f * detuneR) / sampleRate;
        const w = k === 0 ? 0.34 : 0.24;
        // Soft warm timbre: fundamental + tiny gentle 2nd harmonic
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

  // --- ARRANGEMENT SEQUENCER: WALK EVERY PLAYBACK BAR ---

  const humanJitter = () => Math.round(rand() * 0.004 * sampleRate); // ±4ms organic micro-timing

  for (const bar of blueprint.bars) {
    // Respect pickup / silent bars — never slam drums over opening rests!
    if (bar.isSilentOrPickup) continue;

    const barDurSec = Math.max(0.4, bar.endSec - bar.startSec);
    const numBeats = Math.max(2, bar.timeSigNumerator);
    const beatDurSec = barDurSec / numBeats;
    const isIntro = bar.sectionRole === 'intro';
    const isOutro = bar.sectionRole === 'outro';
    const isChorus = bar.sectionRole === 'chorus';
    const dyn = bar.energy;

    // 1. Harmonic Bass & Warm String Pad (in-tune with Capo & every half-bar chord change!)
    for (const chord of bar.chords) {
      const cStartSec = bar.startSec + chord.startFrac * barDurSec;
      const cDurSec = Math.max(0.25, chord.durFrac * barDurSec);
      const cStartSample = Math.floor(cStartSec * sampleRate);

      const bassGain = blueprint.hasBuiltInBass
        ? 0.22 // Subtle support if tab already includes a bass track
        : isIntro
          ? 0.62
          : isChorus
            ? 0.88
            : 0.75;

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
        // Graceful sustained final chord resolution
        addWarmBassNote(cStartSample, cDurSec + 1.1, chord.bassMidi, bassGain * 0.85);
        addWarmStringPad(cStartSample, cDurSec + 1.2, chord.bassMidi, chord.quality, padGain * 0.9);
      } else {
        addWarmBassNote(cStartSample, cDurSec * 0.94, chord.bassMidi, bassGain);
        // On Pop/Rock or Chorus 4/4 full-bar chord, add a soft melodic fifth pulse on beat 3.5 or 4
        if (resolvedStyle === 'pop-rock' && chord.durFrac >= 0.9 && numBeats === 4) {
          const walkSample = Math.floor((cStartSec + beatDurSec * 2.5) * sampleRate);
          addWarmBassNote(walkSample, beatDurSec * 0.7, chord.bassMidi, bassGain * 0.65);
          const fifthSample = Math.floor((cStartSec + beatDurSec * 3.5) * sampleRate);
          addWarmBassNote(fifthSample, beatDurSec * 0.45, chord.bassMidi + 7, bassGain * 0.55);
        }
        addWarmStringPad(cStartSample, cDurSec * 0.96, chord.bassMidi, chord.quality, padGain);
      }
    }

    // 2. Style-Specific Organic Percussion
    if (resolvedStyle === 'ambient-strings') {
      continue;
    }

    if (bar.isFinalBar) {
      // Gentle downbeat resolution + soft cymbal shimmer on the final bar, no more beats after
      const endStart = Math.floor(bar.startSec * sampleRate);
      if (resolvedStyle === 'pop-rock') {
        addAcousticKick(endStart, 0.75);
      } else {
        addCajonBass(endStart, 0.65);
      }
      addSoftCymbalShimmer(endStart, 0.7, 1.8);
      continue;
    }

    // Intro: keep percussion spacious & tasteful (only light shaker on the last bar of intro)
    if (isIntro && resolvedStyle !== 'pop-rock') {
      if (bar.isPhraseEnd) {
        for (let b = 0; b < numBeats; b += 1) {
          const s0 = Math.floor((bar.startSec + b * beatDurSec) * sampleRate) + humanJitter();
          addShaker(s0, 0.35 + b * 0.08, 0.065);
        }
      }
      continue;
    }

    const drumScale = isOutro ? 0.52 : isChorus ? 0.95 : 0.74;

    if (resolvedStyle === 'ballad-cajon') {
      // Tailored for lyrical acoustic fingerstyle (like 70 BPM 女儿情 & 3/4 waltzes!)
      if (numBeats === 3) {
        // Gentle 3/4 Waltz: Beat 1 Cajon Bass, Beat 2 & 3 Soft Shaker + light wood tap on Beat 3
        addCajonBass(Math.floor(bar.startSec * sampleRate), 0.78 * drumScale);
        addShaker(Math.floor((bar.startSec + beatDurSec) * sampleRate) + humanJitter(), 0.55 * drumScale);
        addShaker(Math.floor((bar.startSec + beatDurSec * 2) * sampleRate) + humanJitter(), 0.45 * drumScale);
        if (isChorus) {
          addWoodRimOrSlap(Math.floor((bar.startSec + beatDurSec * 2) * sampleRate) + humanJitter(), 0.32 * drumScale, true);
        }
      } else {
        // 4/4 Lyrical Fingerstyle Cajon Groove:
        // Beat 1: Warm Cajon Bass
        addCajonBass(Math.floor(bar.startSec * sampleRate), 0.82 * drumScale);
        // Beat 2: Soft wood cross-stick (only in Verse/Chorus, super gentle in Verse)
        if (!isOutro) {
          addWoodRimOrSlap(
            Math.floor((bar.startSec + beatDurSec * 1) * sampleRate) + humanJitter(),
            (isChorus ? 0.48 : 0.28) * drumScale,
            true
          );
        }
        // Beat 2.5 (syncopated gentle ghost cajon bass in Chorus for flowing motion)
        if (isChorus) {
          addCajonBass(
            Math.floor((bar.startSec + beatDurSec * 2.5) * sampleRate) + humanJitter(),
            0.52 * drumScale
          );
        } else {
          // Soft beat 3 bass pulse
          addCajonBass(
            Math.floor((bar.startSec + beatDurSec * 2) * sampleRate) + humanJitter(),
            0.46 * drumScale
          );
        }
        // Beat 4: Warm wood cross-stick / cajon slap
        addWoodRimOrSlap(
          Math.floor((bar.startSec + beatDurSec * 3) * sampleRate) + humanJitter(),
          (isChorus ? 0.52 : 0.34) * drumScale,
          !isChorus
        );

        // Silky eighth-note shaker with soft breathing dynamics
        for (let b = 0; b < numBeats; b += 1) {
          const onBeat = Math.floor((bar.startSec + b * beatDurSec) * sampleRate) + humanJitter();
          const offBeat = Math.floor((bar.startSec + (b + 0.5) * beatDurSec) * sampleRate) + humanJitter();
          addShaker(onBeat, (b === 0 || b === 2 ? 0.58 : 0.42) * drumScale, 0.055);
          addShaker(offBeat, 0.28 * drumScale, 0.042);
        }

        // Subtle phrase turnaround tap at end of 4-bar phrases
        if (bar.isPhraseEnd && !isOutro) {
          addCajonBass(
            Math.floor((bar.startSec + beatDurSec * 3.75) * sampleRate),
            0.42 * drumScale
          );
        }
      }
    } else if (resolvedStyle === 'folk-rimshot') {
      // Crisp Acoustic Folk Groove: Soft Kick + Warm Wood Cross-Stick + Light Shaker
      addAcousticKick(Math.floor(bar.startSec * sampleRate), 0.72 * drumScale);
      if (numBeats === 3) {
        addWoodRimOrSlap(Math.floor((bar.startSec + beatDurSec) * sampleRate) + humanJitter(), 0.45 * drumScale, true);
        addWoodRimOrSlap(Math.floor((bar.startSec + beatDurSec * 2) * sampleRate) + humanJitter(), 0.36 * drumScale, true);
      } else {
        addWoodRimOrSlap(Math.floor((bar.startSec + beatDurSec * 1) * sampleRate) + humanJitter(), 0.52 * drumScale, true);
        addAcousticKick(Math.floor((bar.startSec + beatDurSec * 2.5) * sampleRate) + humanJitter(), 0.55 * drumScale);
        addWoodRimOrSlap(Math.floor((bar.startSec + beatDurSec * 3) * sampleRate) + humanJitter(), 0.58 * drumScale, true);
      }
      for (let b = 0; b < numBeats; b += 1) {
        addShaker(Math.floor((bar.startSec + b * beatDurSec) * sampleRate) + humanJitter(), 0.62 * drumScale, 0.045);
        addShaker(Math.floor((bar.startSec + (b + 0.5) * beatDurSec) * sampleRate) + humanJitter(), 0.34 * drumScale, 0.038);
      }
      if (bar.isPhraseEnd && isChorus) {
        addSoftCymbalShimmer(Math.floor(bar.startSec * sampleRate), 0.45, 0.9);
      }
    } else if (resolvedStyle === 'pop-rock') {
      // Full Studio Acoustic Pop/Rock Drum Kit
      const rockScale = dyn * 0.9;
      addAcousticKick(Math.floor(bar.startSec * sampleRate), 0.92 * rockScale);
      if (numBeats === 3) {
        addStudioSnare(Math.floor((bar.startSec + beatDurSec * 2) * sampleRate) + humanJitter(), 0.75 * rockScale);
      } else {
        addStudioSnare(Math.floor((bar.startSec + beatDurSec * 1) * sampleRate) + humanJitter(), 0.82 * rockScale);
        addAcousticKick(Math.floor((bar.startSec + beatDurSec * 2) * sampleRate) + humanJitter(), 0.8 * rockScale);
        if (isChorus) {
          addAcousticKick(Math.floor((bar.startSec + beatDurSec * 2.5) * sampleRate) + humanJitter(), 0.62 * rockScale);
        }
        addStudioSnare(Math.floor((bar.startSec + beatDurSec * 3) * sampleRate) + humanJitter(), 0.86 * rockScale);
        // Subtle 4-bar fill
        if (bar.isPhraseEnd && !isOutro) {
          addStudioSnare(Math.floor((bar.startSec + beatDurSec * 3.5) * sampleRate), 0.55 * rockScale);
          addStudioSnare(Math.floor((bar.startSec + beatDurSec * 3.75) * sampleRate), 0.68 * rockScale);
        }
      }
      for (let b = 0; b < numBeats; b += 1) {
        addShaker(Math.floor((bar.startSec + b * beatDurSec) * sampleRate) + humanJitter(), 0.85 * rockScale, 0.036);
        addShaker(Math.floor((bar.startSec + (b + 0.5) * beatDurSec) * sampleRate) + humanJitter(), 0.5 * rockScale, 0.03);
      }
      if (isChorus && bar.playbackBarIndex % 4 === 0) {
        addSoftCymbalShimmer(Math.floor(bar.startSec * sampleRate), 0.62, 1.2);
      }
    }
  }

  // --- WARM STEREO ROOM REVERB PASS (4 Low-Passed Early/Late Comb Delays) ---
  const tapDelaysL = [751, 1087, 1489, 2027]; // ~17ms, 25ms, 34ms, 46ms
  const tapDelaysR = [823, 1171, 1579, 2141];
  const tapGains = [0.22, 0.16, 0.12, 0.09];
  const fb = 0.42;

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
      const delayedL = bufL[ptrL];
      const delayedR = bufR[ptrR];
      lpL = lpL * 0.45 + delayedL * 0.55;
      lpR = lpR * 0.45 + delayedR * 0.55;
      bufL[ptrL] = verbSendL[i] + lpL * fb;
      bufR[ptrR] = verbSendR[i] + lpR * fb;
      left[i] += lpL * g;
      right[i] += lpR * g;
      ptrL = (ptrL + 1) % dL;
      ptrR = (ptrR + 1) % dR;
    }
  }

  // --- MASTER SOFT-LIMIT & NORMALIZE TO -1.8 dB ---
  let peak = 0.001;
  for (let i = 0; i < totalSamples; i += 1) {
    const a = Math.max(Math.abs(left[i]), Math.abs(right[i]));
    if (a > peak) peak = a;
  }
  const normGain = Math.min(1.05, 0.82 / peak);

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
    const l = Math.tanh(left[i] * normGain);
    const r = Math.tanh(right[i] * normGain);
    view.setInt16(pos, Math.round(l * 32767), true);
    view.setInt16(pos + 2, Math.round(r * 32767), true);
    pos += 4;
  }

  return { wav, resolvedStyle };
}
