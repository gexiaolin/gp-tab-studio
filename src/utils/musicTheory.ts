export type ScaleId =
  | 'minor-pentatonic'
  | 'major-pentatonic'
  | 'blues'
  | 'major'
  | 'natural-minor'
  | 'dorian';

export interface ScaleDefinition {
  id: ScaleId;
  nameZh: string;
  nameEn: string;
  intervals: number[];
}

export const PITCH_CLASS_NAMES = [
  'C',
  'C#',
  'D',
  'Eb',
  'E',
  'F',
  'F#',
  'G',
  'Ab',
  'A',
  'Bb',
  'B',
] as const;

export const SCALE_DEFINITIONS: ScaleDefinition[] = [
  {
    id: 'minor-pentatonic',
    nameZh: '小调五声',
    nameEn: 'Minor Pentatonic',
    intervals: [0, 3, 5, 7, 10],
  },
  {
    id: 'major-pentatonic',
    nameZh: '大调五声',
    nameEn: 'Major Pentatonic',
    intervals: [0, 2, 4, 7, 9],
  },
  {
    id: 'blues',
    nameZh: '布鲁斯',
    nameEn: 'Blues',
    intervals: [0, 3, 5, 6, 7, 10],
  },
  {
    id: 'major',
    nameZh: '自然大调',
    nameEn: 'Major',
    intervals: [0, 2, 4, 5, 7, 9, 11],
  },
  {
    id: 'natural-minor',
    nameZh: '自然小调',
    nameEn: 'Natural Minor',
    intervals: [0, 2, 3, 5, 7, 8, 10],
  },
  {
    id: 'dorian',
    nameZh: '多利亚',
    nameEn: 'Dorian',
    intervals: [0, 2, 3, 5, 7, 9, 10],
  },
];

const SCALE_MAP = new Map<ScaleId, ScaleDefinition>(
  SCALE_DEFINITIONS.map((def) => [def.id, def])
);

export function getScalePitchClasses(rootPitchClass: number, scaleId: ScaleId): Set<number> {
  const def = SCALE_MAP.get(scaleId) ?? SCALE_DEFINITIONS[0];
  const root = ((rootPitchClass % 12) + 12) % 12;
  return new Set(def.intervals.map((iv) => (root + iv) % 12));
}

// Krumhansl-Schmuckler tonal correlation weights
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function pearsonCorrelation(x: number[], y: number[]): number {
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < 12; i += 1) {
    sumX += x[i];
    sumY += y[i];
  }
  const meanX = sumX / 12;
  const meanY = sumY / 12;

  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < 12; i += 1) {
    const dx = x[i] - meanX;
    const dy = y[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  return den > 1e-8 ? num / den : 0;
}

export interface DetectedKeyResult {
  rootPitchClass: number;
  scaleId: ScaleId;
  rootName: string;
  confidence: number;
}

/**
 * Estimates the most likely musical key and guitar-friendly scale from a track's MIDI notes.
 */
export function detectKeyAndScale(midiNotes: number[]): DetectedKeyResult | null {
  if (midiNotes.length < 4) return null;

  const hist = new Array<number>(12).fill(0);
  for (let i = 0; i < midiNotes.length; i += 1) {
    const pc = ((midiNotes[i] % 12) + 12) % 12;
    // Slightly emphasize opening and cadential closing notes
    const weight = i < 4 || i >= midiNotes.length - 4 ? 1.8 : 1.0;
    hist[pc] += weight;
  }

  const totalWeight = hist.reduce((a, b) => a + b, 0);
  if (totalWeight <= 0) return null;

  let bestRoot = 0;
  let bestMode: 'major' | 'minor' = 'major';
  let bestCorr = -Infinity;

  for (let root = 0; root < 12; root += 1) {
    const rotated = Array.from({ length: 12 }, (_, i) => hist[(root + i) % 12]);
    const majCorr = pearsonCorrelation(rotated, MAJOR_PROFILE);
    if (majCorr > bestCorr) {
      bestCorr = majCorr;
      bestRoot = root;
      bestMode = 'major';
    }
    const minCorr = pearsonCorrelation(rotated, MINOR_PROFILE);
    if (minCorr > bestCorr) {
      bestCorr = minCorr;
      bestRoot = root;
      bestMode = 'minor';
    }
  }

  // Refine minor/major to pentatonic if >= 90% of note weight sits inside the 5-note box
  let scaleId: ScaleId = bestMode === 'major' ? 'major' : 'natural-minor';
  const pentatonicId: ScaleId = bestMode === 'major' ? 'major-pentatonic' : 'minor-pentatonic';
  const pentSet = getScalePitchClasses(bestRoot, pentatonicId);
  let pentWeight = 0;
  for (let pc = 0; pc < 12; pc += 1) {
    if (pentSet.has(pc)) pentWeight += hist[pc];
  }
  if (pentWeight / totalWeight >= 0.9) {
    scaleId = pentatonicId;
  }

  return {
    rootPitchClass: bestRoot,
    scaleId,
    rootName: PITCH_CLASS_NAMES[bestRoot],
    confidence: Math.max(0, Math.min(1, (bestCorr + 1) / 2)),
  };
}
