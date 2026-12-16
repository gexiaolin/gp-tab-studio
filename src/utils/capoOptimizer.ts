export interface ChordDiagramShape {
  name: string;
  /** 6 strings low-E (index 0) to high-E (index 5): -1 = muted X, 0 = open, >0 = fret */
  frets: [number, number, number, number, number, number];
  isOpenFriendly: boolean;
}

const NOTE_TO_PC: Record<string, number> = {
  C: 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  F: 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
};

const PC_TO_SHARP = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

/** Common open-position & basic chord shapes for SVG diagram rendering */
export const COMMON_CHORD_SHAPES: Record<string, ChordDiagramShape> = {
  C: { name: 'C', frets: [-1, 3, 2, 0, 1, 0], isOpenFriendly: true },
  Cmaj7: { name: 'Cmaj7', frets: [-1, 3, 2, 0, 0, 0], isOpenFriendly: true },
  C7: { name: 'C7', frets: [-1, 3, 2, 3, 1, 0], isOpenFriendly: true },
  D: { name: 'D', frets: [-1, -1, 0, 2, 3, 2], isOpenFriendly: true },
  Dm: { name: 'Dm', frets: [-1, -1, 0, 2, 3, 1], isOpenFriendly: true },
  Dm7: { name: 'Dm7', frets: [-1, -1, 0, 2, 1, 1], isOpenFriendly: true },
  D7: { name: 'D7', frets: [-1, -1, 0, 2, 1, 2], isOpenFriendly: true },
  E: { name: 'E', frets: [0, 2, 2, 1, 0, 0], isOpenFriendly: true },
  Em: { name: 'Em', frets: [0, 2, 2, 0, 0, 0], isOpenFriendly: true },
  Em7: { name: 'Em7', frets: [0, 2, 0, 0, 0, 0], isOpenFriendly: true },
  E7: { name: 'E7', frets: [0, 2, 0, 1, 0, 0], isOpenFriendly: true },
  F: { name: 'F', frets: [1, 3, 3, 2, 1, 1], isOpenFriendly: false },
  Fmaj7: { name: 'Fmaj7', frets: [-1, -1, 3, 2, 1, 0], isOpenFriendly: true },
  G: { name: 'G', frets: [3, 2, 0, 0, 0, 3], isOpenFriendly: true },
  G7: { name: 'G7', frets: [3, 2, 0, 0, 0, 1], isOpenFriendly: true },
  A: { name: 'A', frets: [-1, 0, 2, 2, 2, 0], isOpenFriendly: true },
  Am: { name: 'Am', frets: [-1, 0, 2, 2, 1, 0], isOpenFriendly: true },
  Am7: { name: 'Am7', frets: [-1, 0, 2, 0, 1, 0], isOpenFriendly: true },
  A7: { name: 'A7', frets: [-1, 0, 2, 0, 2, 0], isOpenFriendly: true },
  B7: { name: 'B7', frets: [-1, 2, 1, 2, 0, 2], isOpenFriendly: true },
  Bm: { name: 'Bm', frets: [-1, 2, 4, 4, 3, 2], isOpenFriendly: false },
};

const OPEN_FRIENDLY_BASES = new Set([
  'C',
  'Cmaj7',
  'C7',
  'Cadd9',
  'D',
  'Dm',
  'Dm7',
  'D7',
  'Dsus4',
  'E',
  'Em',
  'Em7',
  'E7',
  'Fmaj7',
  'G',
  'G7',
  'G6',
  'A',
  'Am',
  'Am7',
  'A7',
  'Asus2',
  'Asus4',
  'B7',
]);

export interface ParsedChord {
  raw: string;
  rootPc: number;
  quality: string;
}

export function parseChordSymbol(symbol: string): ParsedChord | null {
  const cleaned = symbol.trim();
  const match = cleaned.match(/^([A-G])([#b]?)(.*)$/);
  if (!match) return null;
  const rootKey = `${match[1]}${match[2]}`;
  const rootPc = NOTE_TO_PC[rootKey];
  if (rootPc === undefined) return null;
  // Strip slash bass for base quality scoring
  const quality = match[3].split('/')[0] || '';
  return { raw: cleaned, rootPc, quality };
}

export function transposeChordSymbol(chord: ParsedChord, semitones: number): string {
  const nextPc = (((chord.rootPc + semitones) % 12) + 12) % 12;
  return `${PC_TO_SHARP[nextPc]}${chord.quality}`;
}

export function isOpenFriendlyChord(chordSymbol: string): boolean {
  if (OPEN_FRIENDLY_BASES.has(chordSymbol)) return true;
  const parsed = parseChordSymbol(chordSymbol);
  if (!parsed) return false;
  const simplified = `${PC_TO_SHARP[parsed.rootPc]}${parsed.quality.startsWith('m') && !parsed.quality.startsWith('maj') ? 'm' : ''}`;
  return OPEN_FRIENDLY_BASES.has(simplified);
}

export interface CapoRecommendation {
  capo: number;
  score: number; // 0..100 comfort score
  openCount: number;
  barreCount: number;
  mappings: {
    original: string;
    playedShape: string;
    isOpenFriendly: boolean;
    diagram?: ChordDiagramShape;
  }[];
}

/**
 * Evaluates Capo 0..9 to find the positions that eliminate barre chords and yield
 * the easiest open-position chord shapes.
 */
export function computeCapoRecommendations(chordSymbols: string[]): CapoRecommendation[] {
  const uniqueRaw = Array.from(
    new Set(chordSymbols.map((c) => c.trim()).filter(Boolean))
  );
  const parsed = uniqueRaw
    .map((raw) => parseChordSymbol(raw))
    .filter((p): p is ParsedChord => p !== null);

  if (parsed.length === 0) return [];

  const recs: CapoRecommendation[] = [];

  for (let capo = 0; capo <= 9; capo += 1) {
    let openCount = 0;
    let barreCount = 0;

    const mappings = parsed.map((ch) => {
      const playedShape = transposeChordSymbol(ch, -capo);
      const openOk = isOpenFriendlyChord(playedShape);
      if (openOk) openCount += 1;
      else barreCount += 1;

      const baseShape = playedShape.replace(/(add9|sus[24]|6)$/, '');
      const diagram = COMMON_CHORD_SHAPES[playedShape] ?? COMMON_CHORD_SHAPES[baseShape];

      return {
        original: ch.raw,
        playedShape,
        isOpenFriendly: openOk,
        diagram,
      };
    });

    // Comfort score: heavily rewards open chords, lightly penalizes very high capo frets (>7)
    const openRatio = openCount / parsed.length;
    const highCapoPenalty = capo > 7 ? (capo - 7) * 5 : capo * 0.8;
    const score = Math.max(0, Math.min(100, Math.round(openRatio * 100 - highCapoPenalty)));

    recs.push({
      capo,
      score,
      openCount,
      barreCount,
      mappings,
    });
  }

  return recs.sort((a, b) => b.score - a.score || a.capo - b.capo);
}
