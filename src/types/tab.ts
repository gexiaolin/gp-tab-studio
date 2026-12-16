export type Locale = 'zh' | 'en';

export type TabFormat = 'gp3' | 'gp4' | 'gp5' | 'gpx' | 'gp' | 'tex' | 'xml';

export interface StoredTab {
  id: string;
  title: string;
  artist: string;
  fileName: string;
  format: TabFormat;
  /** Raw binary content for Guitar Pro / MusicXML files */
  data?: ArrayBuffer;
  /** Plain text content for AlphaTex files */
  tex?: string;
  trackCount?: number;
  bpm?: number;
  favorite: boolean;
  isDemo?: boolean;
  tags?: string[];
  description?: string;
  createdAt: number;
  lastOpenedAt: number;
}

export interface StoredSoundFont {
  id: string;
  name: string;
  fileName: string;
  size: number;
  data: ArrayBuffer;
  createdAt: number;
}

export interface SectionMarker {
  index: number;
  marker: string;
  text: string;
  /** 1-based bar numbers */
  startBar: number;
  endBar: number;
  startTick: number;
  endTick: number;
}

export interface PracticeBookmark {
  id: string;
  tabId: string;
  name: string;
  startTick: number;
  endTick: number;
  startBar: number;
  endBar: number;
  speed: number;
  createdAt: number;
}

export interface TrackPref {
  volume: number;
  mute: boolean;
  solo: boolean;
  transpose: number;
}

export interface TabPreferences {
  tabId: string;
  playbackSpeed: number;
  zoom: number;
  selectedTrackIndexes: number[];
  trackStates: Record<number, TrackPref>;
  updatedAt: number;
}

export interface TrackItem {
  index: number;
  name: string;
  shortName: string;
  isPercussion: boolean;
  stringCount: number;
  /** MIDI tuning pitches from highest string (string 1) to lowest string */
  tuning: number[];
  capo: number;
  volume: number; // 0 to 1.5 (normalized multiplier for alphaTab changeTrackVolume)
  mute: boolean;
  solo: boolean;
  transpose: number; // -12 to +12 semitones
  selected: boolean;
}

export interface ActiveNote {
  /** 1-based string index where 1 = highest string (e.g., high E) */
  stringNumber: number;
  fret: number;
  midiValue: number;
  trackIndex: number;
  isDead?: boolean;
  isGhost?: boolean;
  isHammerPull?: boolean;
  isBend?: boolean;
}

export type ScoreLayoutMode = 'page' | 'horizontal';
export type NotationProfile = 'default' | 'tab' | 'score';
export type ScorePaperTheme = 'paper' | 'dark';

export interface SpeedTrainerConfig {
  enabled: boolean;
  startSpeed: number; // e.g. 0.6
  targetSpeed: number; // e.g. 1.0
  stepPercent: number; // e.g. 5 (meaning +0.05)
  loopsPerStep: number; // e.g. 2
  completedLoopsInStep: number;
}

export interface StoredBackingTrack {
  tabId: string;
  fileName: string;
  mimeType: string;
  size: number;
  data: ArrayBuffer;
  offsetMs: number;
  syncRatio: number; // 0.90 to 1.10
  pitchSemitones: number; // -6 to +6
  volume: number; // 0 to 1.5
  enabled: boolean;
  createdAt: number;
}

export interface BackingTrackUiState {
  loaded: boolean;
  isDecoding: boolean;
  fileName: string;
  durationMs: number;
  peaks: number[];
  offsetMs: number;
  syncRatio: number;
  pitchSemitones: number;
  volume: number;
  enabled: boolean;
}

export type WaitModeTolerance = 'strict' | 'normal' | 'relaxed';

export interface PracticeBeatNote {
  midiValue: number;
  /** 1-based top-down guitar string number (1 = highest string) */
  stringNumber: number;
  fret: number;
  noteName: string;
}

export interface PracticeBeatTarget {
  index: number;
  barIndex: number;
  barNumber: number;
  tick: number;
  trackIndex: number;
  chordName?: string;
  notes: PracticeBeatNote[];
}

export interface ScaleOverlayState {
  enabled: boolean;
  rootPitchClass: number; // 0 = C .. 11 = B
  scaleId:
    | 'minor-pentatonic'
    | 'major-pentatonic'
    | 'blues'
    | 'major'
    | 'natural-minor'
    | 'dorian';
}

export interface PracticeSessionRecord {
  id: string;
  tabId: string;
  tabTitle: string;
  /** Local calendar day YYYY-MM-DD */
  dateKey: string;
  durationSec: number;
  maxSpeedPercent: number;
  mode: 'play' | 'trainer' | 'wait';
  createdAt: number;
}
