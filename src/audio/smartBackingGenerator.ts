import { midi, Settings, type model } from '@coderline/alphatab';
import type {
  AccompanimentBarPlan,
  ChordSlice,
  ScoreAccompanimentBlueprint,
} from '@/audio/smartBackingSynthJs';

export {
  recommendBackingStyle,
  renderSmartAccompanimentWav,
  type AccompanimentBarPlan,
  type ChordSlice,
  type ResolvedBackingStyle,
  type ScoreAccompanimentBlueprint,
} from '@/audio/smartBackingSynthJs';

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
