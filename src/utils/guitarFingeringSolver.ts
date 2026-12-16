import { STANDARD_GUITAR_TUNING, midiToNoteName } from '@/utils/music';

export type PositionPreference = 'auto' | 'open' | 'mid' | 'high';

export interface RawNoteEvent {
  /** Start time in seconds */
  startSec: number;
  /** Duration in seconds */
  durationSec: number;
  /** One or more simultaneous MIDI note numbers */
  midiNotes: number[];
}

export interface FretPlacement {
  /** 1-based top-down guitar string number (1 = highest string) */
  stringNumber: number;
  fret: number;
  midi: number;
}

export interface SolvedEvent {
  startSec: number;
  durationSec: number;
  placements: FretPlacement[];
}

interface CandidateVoicing {
  placements: FretPlacement[];
  avgFret: number;
  avgString: number;
  emissionCost: number;
}

function clampMidiToGuitarRange(midi: number, tuning: number[], maxFret: number): number {
  const minMidi = Math.min(...tuning);
  const maxMidi = Math.max(...tuning) + maxFret;
  let value = Math.round(midi);
  while (value < minMidi) value += 12;
  while (value > maxMidi) value -= 12;
  return value;
}

function positionCost(fret: number, pref: PositionPreference): number {
  if (pref === 'open') {
    if (fret === 0) return -0.8;
    if (fret <= 5) return 0;
    return (fret - 5) * 1.4;
  }
  if (pref === 'mid') {
    if (fret >= 5 && fret <= 12) return 0;
    if (fret === 0) return 1.5;
    return Math.min(Math.abs(fret - 5), Math.abs(fret - 12)) * 1.1;
  }
  if (pref === 'high') {
    if (fret >= 10 && fret <= 19) return 0;
    if (fret === 0) return 3.0;
    return Math.abs(fret - 13) * 0.9;
  }
  // 'auto': mild preference for comfortable frets 0..12
  if (fret === 0) return -0.35;
  if (fret <= 12) return fret * 0.08;
  return 1.0 + (fret - 12) * 0.35;
}

function generateCandidatesForEvent(
  midiNotes: number[],
  tuning: number[],
  maxFret: number,
  pref: PositionPreference
): CandidateVoicing[] {
  const uniqueMidis = Array.from(
    new Set(midiNotes.map((m) => clampMidiToGuitarRange(m, tuning, maxFret)))
  )
    .sort((a, b) => a - b)
    .slice(0, tuning.length);

  if (uniqueMidis.length === 0) return [];

  // Single note fast path
  if (uniqueMidis.length === 1) {
    const midi = uniqueMidis[0];
    const results: CandidateVoicing[] = [];
    for (let sIdx = 0; sIdx < tuning.length; sIdx += 1) {
      const fret = midi - tuning[sIdx];
      if (fret >= 0 && fret <= maxFret) {
        const stringNumber = sIdx + 1;
        results.push({
          placements: [{ stringNumber, fret, midi }],
          avgFret: fret,
          avgString: stringNumber,
          emissionCost: positionCost(fret, pref),
        });
      }
    }
    return results;
  }

  // Multi-note chord backtracking (one note per string, comfortable hand span <= 4 frets)
  const perNoteOptions: FretPlacement[][] = uniqueMidis.map((midi) => {
    const opts: FretPlacement[] = [];
    for (let sIdx = 0; sIdx < tuning.length; sIdx += 1) {
      const fret = midi - tuning[sIdx];
      if (fret >= 0 && fret <= maxFret) {
        opts.push({ stringNumber: sIdx + 1, fret, midi });
      }
    }
    return opts;
  });

  const voicings: CandidateVoicing[] = [];
  const usedStrings = new Set<number>();
  const current: FretPlacement[] = [];

  const dfs = (idx: number) => {
    if (voicings.length >= 64) return;
    if (idx === perNoteOptions.length) {
      const fretted = current.filter((p) => p.fret > 0).map((p) => p.fret);
      const minF = fretted.length > 0 ? Math.min(...fretted) : 0;
      const maxF = fretted.length > 0 ? Math.max(...fretted) : 0;
      const span = maxF - minF;
      if (span > 5) return;

      const avgFret =
        fretted.length > 0
          ? fretted.reduce((a, b) => a + b, 0) / fretted.length
          : 0;
      const avgString =
        current.reduce((a, p) => a + p.stringNumber, 0) / current.length;

      let cost = span > 3 ? (span - 3) * 3.5 : span * 0.4;
      for (const p of current) {
        cost += positionCost(p.fret, pref);
      }

      voicings.push({
        placements: [...current].sort((a, b) => b.stringNumber - a.stringNumber),
        avgFret,
        avgString,
        emissionCost: cost,
      });
      return;
    }

    for (const opt of perNoteOptions[idx]) {
      if (usedStrings.has(opt.stringNumber)) continue;
      usedStrings.add(opt.stringNumber);
      current.push(opt);
      dfs(idx + 1);
      current.pop();
      usedStrings.delete(opt.stringNumber);
    }
  };

  dfs(0);

  if (voicings.length > 0) {
    voicings.sort((a, b) => a.emissionCost - b.emissionCost);
    return voicings.slice(0, 16);
  }

  // Fallback if chord cannot fit comfortably on distinct strings: take strongest root + top note
  return generateCandidatesForEvent([uniqueMidis[0]], tuning, maxFret, pref);
}

/**
 * Globally optimal ergonomic guitar fingering via Viterbi Dynamic Programming.
 * Minimizes hand position jumps, awkward fret stretches, and erratic string skips.
 */
export function solveOptimalGuitarFingering(
  events: RawNoteEvent[],
  options?: {
    tuning?: number[];
    maxFret?: number;
    preference?: PositionPreference;
  }
): SolvedEvent[] {
  const tuning = options?.tuning?.length ? options.tuning : STANDARD_GUITAR_TUNING;
  const maxFret = options?.maxFret ?? 20;
  const pref = options?.preference ?? 'auto';

  const validEvents: { event: RawNoteEvent; candidates: CandidateVoicing[] }[] = [];
  for (const ev of events) {
    const candidates = generateCandidatesForEvent(ev.midiNotes, tuning, maxFret, pref);
    if (candidates.length > 0) {
      validEvents.push({ event: ev, candidates });
    }
  }

  if (validEvents.length === 0) return [];

  const n = validEvents.length;
  const dpCost: number[][] = [];
  const dpBack: number[][] = [];

  // Initialize t = 0
  dpCost.push(validEvents[0].candidates.map((c) => c.emissionCost));
  dpBack.push(validEvents[0].candidates.map(() => -1));

  // Forward DP pass
  for (let t = 1; t < n; t += 1) {
    const prevCands = validEvents[t - 1].candidates;
    const curCands = validEvents[t].candidates;
    const prevCosts = dpCost[t - 1];

    const curCosts = new Array<number>(curCands.length).fill(Infinity);
    const curBacks = new Array<number>(curCands.length).fill(0);

    for (let j = 0; j < curCands.length; j += 1) {
      const cur = curCands[j];
      for (let i = 0; i < prevCands.length; i += 1) {
        const prev = prevCands[i];
        // Open string transitions incur minimal left-hand movement penalty
        const handDist =
          cur.avgFret === 0 || prev.avgFret === 0
            ? Math.abs(cur.avgFret - prev.avgFret) * 0.25
            : Math.abs(cur.avgFret - prev.avgFret) * 1.45;
        const stringSkip = Math.abs(cur.avgString - prev.avgString) * 0.45;
        const hugeJumpPenalty = handDist > 6 ? (handDist - 6) * 2.0 : 0;

        const total = prevCosts[i] + cur.emissionCost + handDist + stringSkip + hugeJumpPenalty;
        if (total < curCosts[j]) {
          curCosts[j] = total;
          curBacks[j] = i;
        }
      }
    }

    dpCost.push(curCosts);
    dpBack.push(curBacks);
  }

  // Backtrack optimal path
  const chosenIdx = new Array<number>(n).fill(0);
  let bestLast = 0;
  for (let j = 1; j < dpCost[n - 1].length; j += 1) {
    if (dpCost[n - 1][j] < dpCost[n - 1][bestLast]) {
      bestLast = j;
    }
  }
  chosenIdx[n - 1] = bestLast;
  for (let t = n - 1; t > 0; t -= 1) {
    chosenIdx[t - 1] = dpBack[t][chosenIdx[t]];
  }

  return validEvents.map((item, t) => ({
    startSec: item.event.startSec,
    durationSec: item.event.durationSec,
    placements: item.candidates[chosenIdx[t]].placements,
  }));
}

function quantizeSixteenthsToDuration(sixteenths: number): { denom: number; consumed: number } {
  if (sixteenths >= 16) return { denom: 1, consumed: 16 };
  if (sixteenths >= 8) return { denom: 2, consumed: 8 };
  if (sixteenths >= 4) return { denom: 4, consumed: 4 };
  if (sixteenths >= 2) return { denom: 8, consumed: 2 };
  return { denom: 16, consumed: 1 };
}

/**
 * Converts a DP-solved fingering sequence into clean, valid alphaTab 1.9 AlphaTex notation.
 */
export function solvedEventsToAlphaTex(
  solved: SolvedEvent[],
  options: {
    title: string;
    subtitle?: string;
    artist?: string;
    bpm: number;
    beatsPerBar?: number;
    tuning?: number[];
    instrument?: string;
  }
): string {
  const tuning = options.tuning?.length ? options.tuning : STANDARD_GUITAR_TUNING;
  const bpm = Math.max(40, Math.min(240, Math.round(options.bpm || 100)));
  const beatsPerBar = options.beatsPerBar ?? 4;
  const barSixteenths = beatsPerBar * 4;
  const sixteenthSec = 60 / bpm / 4;

  const safeTitle = (options.title || 'Transcribed Tab').replace(/"/g, "'");
  const safeSub = (options.subtitle || 'Generated with GP Tab Studio Viterbi DP Solver').replace(
    /"/g,
    "'"
  );
  const safeArtist = (options.artist || 'GP Tab Studio').replace(/"/g, "'");
  const tuningStr = tuning.map((m) => midiToNoteName(m, true)).join(' ');
  const instrument = options.instrument || (tuning.length === 4 ? 'electricbassfinger' : 'electricguitarclean');

  if (solved.length === 0) {
    return `\\title "${safeTitle}"\n\\tempo ${bpm}\n\\track ("Guitar" "Gt")\n\\staff {score tabs}\n\\tuning (${tuningStr})\n\\instrument ${instrument}\n\\ts (${beatsPerBar} 4)\nr.1 |`;
  }

  const baseStart = Math.min(...solved.map((e) => e.startSec));
  const bars: string[][] = [];
  let currentBar: string[] = [];
  let barPos = 0;

  const pushToken = (token: string, sixteenths: number) => {
    let remaining = sixteenths;
    let first = true;
    while (remaining > 0) {
      const spaceInBar = barSixteenths - barPos;
      const chunk = Math.min(remaining, spaceInBar);
      const q = quantizeSixteenthsToDuration(chunk);
      const actual = Math.min(q.consumed, spaceInBar);
      const actualQ = quantizeSixteenthsToDuration(actual);
      if (first) {
        currentBar.push(`${token}.${actualQ.denom}`);
        first = false;
      } else {
        // Fill continuation with rest to keep clean bar alignment
        currentBar.push(`r.${actualQ.denom}`);
      }
      barPos += actualQ.consumed;
      remaining -= actualQ.consumed;
      if (barPos >= barSixteenths) {
        bars.push(currentBar);
        currentBar = [];
        barPos = 0;
      }
    }
  };

  let cursorGrid = 0;

  for (let i = 0; i < solved.length; i += 1) {
    const ev = solved[i];
    const startGrid = Math.max(cursorGrid, Math.round((ev.startSec - baseStart) / sixteenthSec));

    // Insert rest gap if needed
    const gap = startGrid - cursorGrid;
    if (gap > 0 && gap <= barSixteenths * 2) {
      pushToken('r', gap);
      cursorGrid = startGrid;
    } else if (gap > barSixteenths * 2) {
      // Compress excessively long silence to at most 1 full bar rest
      pushToken('r', barSixteenths);
      cursorGrid = startGrid;
    }

    const nextStartGrid =
      i + 1 < solved.length
        ? Math.round((solved[i + 1].startSec - baseStart) / sixteenthSec)
        : startGrid + Math.max(2, Math.round(ev.durationSec / sixteenthSec));

    const maxAllowed = Math.max(1, nextStartGrid - startGrid);
    const rawDurGrid = Math.max(1, Math.round(ev.durationSec / sixteenthSec));
    const durGrid = Math.min(16, Math.max(1, Math.min(rawDurGrid, maxAllowed)));

    const noteToken =
      ev.placements.length === 1
        ? `${ev.placements[0].fret}.${ev.placements[0].stringNumber}`
        : `(${ev.placements.map((p) => `${p.fret}.${p.stringNumber}`).join(' ')})`;

    pushToken(noteToken, durGrid);
    cursorGrid = startGrid + durGrid;
  }

  // Pad trailing incomplete bar with rests
  if (currentBar.length > 0 && barPos < barSixteenths) {
    pushToken('r', barSixteenths - barPos);
  }

  const barLines = bars
    .slice(0, 128) // Keep score snappy & readable
    .map((tokens, idx) => {
      const prefix = idx === 0 ? '\\section "Part A"\n' : idx > 0 && idx % 8 === 0 ? `\\section "Bar ${idx + 1}"\n` : '';
      return `${prefix}${tokens.join(' ')} |`;
    })
    .join('\n');

  return `\\title "${safeTitle}"
\\subtitle "${safeSub}"
\\artist "${safeArtist}"
\\tempo ${bpm}
\\track ("${tuning.length === 4 ? 'Bass' : 'Guitar'}" "${tuning.length === 4 ? 'Bs' : 'Gt'}")
\\staff {score tabs}
\\tuning (${tuningStr})
\\instrument ${instrument}
\\ts (${beatsPerBar} 4)
${barLines}`;
}
