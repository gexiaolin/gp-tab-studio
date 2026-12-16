import { create } from 'zustand';
import type {
  ActiveNote,
  BackingTrackUiState,
  Locale,
  NotationProfile,
  PracticeBeatTarget,
  PracticeBookmark,
  ScaleOverlayState,
  ScoreLayoutMode,
  ScorePaperTheme,
  SectionMarker,
  SpeedTrainerConfig,
  StoredSoundFont,
  StoredTab,
  TrackItem,
} from '@/types/tab';
import { DEMO_SCORES } from '@/data/demoScores';
import { detectInitialLocale } from '@/i18n/translations';

interface StudioState {
  // Locale (i18n)
  locale: Locale;

  // Library & active score
  localTabs: StoredTab[];
  activeTab: StoredTab;
  scoreTitle: string;
  scoreArtist: string;
  scoreTempo: number;
  scoreLoaded: boolean;
  isLoadingScore: boolean;
  errorMessage: string | null;

  // Sections & Practice Bookmarks
  sections: SectionMarker[];
  bookmarks: PracticeBookmark[];

  // Custom SoundFonts
  customSoundFonts: StoredSoundFont[];
  activeSoundFontId: string; // 'builtin' or StoredSoundFont.id
  soundFontProgress: number; // 0 to 1

  // Player state
  playerReady: boolean;
  isPlaying: boolean;
  currentTimeMs: number;
  endTimeMs: number;
  currentTick: number;
  endTick: number;
  currentBarIndex: number;
  totalBars: number;
  playbackSpeed: number; // 0.25 to 2.0
  masterVolume: number; // 0 to 1
  metronomeVolume: number; // 0 or 1
  countInVolume: number; // 0 or 1
  isLooping: boolean;
  hasSelectionRange: boolean;
  selectionStartBar: number | null;
  selectionEndBar: number | null;
  selectionStartTick: number | null;
  selectionEndTick: number | null;

  // Progressive A-B Speed Trainer
  speedTrainer: SpeedTrainerConfig;

  // Synchronized Backing Track (WSOLA AudioWorklet)
  backingTrack: BackingTrackUiState;

  // Scale Overlay on Live Fretboard
  scaleOverlay: ScaleOverlayState;

  // Interactive Wait Mode (extracted beats for active track)
  practiceBeats: PracticeBeatTarget[];
  showWaitModePanel: boolean;

  // Tracks & active notes for Fretboard
  tracks: TrackItem[];
  activeNotes: ActiveNote[];
  fretboardTrackIndex: number;

  // Display & UI settings
  zoom: number; // 0.6 to 1.8
  layoutMode: ScoreLayoutMode;
  notationProfile: NotationProfile;
  paperTheme: ScorePaperTheme;
  showLibrary: boolean;
  showMixer: boolean;
  showFretboard: boolean;
  showBackingPanel: boolean;
  showAlphaTexModal: boolean;
  showShortcutsModal: boolean;
  showTunerModal: boolean;
  showTranscribeModal: boolean;
  showCapoModal: boolean;
  showStatsModal: boolean;
  showPedalboardModal: boolean;
  showMidiModal: boolean;

  // Actions
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;

  setLocalTabs: (tabs: StoredTab[]) => void;
  setActiveTab: (tab: StoredTab) => void;
  setScoreMeta: (meta: {
    title: string;
    artist: string;
    tempo: number;
    totalBars: number;
    tracks: TrackItem[];
    sections: SectionMarker[];
  }) => void;
  setBookmarks: (bookmarks: PracticeBookmark[]) => void;
  setIsLoadingScore: (loading: boolean) => void;
  setErrorMessage: (msg: string | null) => void;

  setCustomSoundFonts: (sfs: StoredSoundFont[]) => void;
  setActiveSoundFontId: (id: string) => void;
  setSoundFontProgress: (progress: number) => void;

  setPlayerReady: (ready: boolean) => void;
  setIsPlaying: (playing: boolean) => void;
  setPosition: (pos: {
    currentTimeMs: number;
    endTimeMs: number;
    currentTick: number;
    endTick: number;
  }) => void;
  setCurrentBarIndex: (index: number) => void;
  setPlaybackSpeed: (speed: number) => void;
  setMasterVolume: (vol: number) => void;
  setMetronomeVolume: (vol: number) => void;
  setCountInVolume: (vol: number) => void;
  setIsLooping: (looping: boolean) => void;
  setSelectionRange: (info: {
    hasRange: boolean;
    startBar: number | null;
    endBar: number | null;
    startTick: number | null;
    endTick: number | null;
  }) => void;

  updateSpeedTrainer: (patch: Partial<SpeedTrainerConfig>) => void;
  setBackingTrack: (patch: Partial<BackingTrackUiState>) => void;
  resetBackingTrack: () => void;
  setScaleOverlay: (patch: Partial<ScaleOverlayState>) => void;
  setPracticeBeats: (beats: PracticeBeatTarget[]) => void;
  toggleWaitModePanel: () => void;
  setShowWaitModePanel: (open: boolean) => void;

  setTracks: (tracks: TrackItem[]) => void;
  updateTrack: (index: number, patch: Partial<TrackItem>) => void;
  setActiveNotes: (notes: ActiveNote[]) => void;
  setFretboardTrackIndex: (index: number) => void;

  setZoom: (zoom: number) => void;
  setLayoutMode: (mode: ScoreLayoutMode) => void;
  setNotationProfile: (profile: NotationProfile) => void;
  setPaperTheme: (theme: ScorePaperTheme) => void;
  toggleLibrary: () => void;
  toggleMixer: () => void;
  toggleFretboard: () => void;
  toggleBackingPanel: () => void;
  setShowBackingPanel: (open: boolean) => void;
  setShowAlphaTexModal: (open: boolean) => void;
  setShowShortcutsModal: (open: boolean) => void;
  setShowTunerModal: (open: boolean) => void;
  setShowTranscribeModal: (open: boolean) => void;
  setShowCapoModal: (open: boolean) => void;
  setShowStatsModal: (open: boolean) => void;
  setShowPedalboardModal: (open: boolean) => void;
  togglePedalboardModal: () => void;
  setShowMidiModal: (open: boolean) => void;
}

const EMPTY_BACKING_TRACK: BackingTrackUiState = {
  loaded: false,
  isDecoding: false,
  fileName: '',
  durationMs: 0,
  peaks: [],
  offsetMs: 0,
  syncRatio: 1.0,
  pitchSemitones: 0,
  volume: 0.85,
  enabled: true,
  generatedStyle: null,
  dspEngine: null,
};

export const useStudioStore = create<StudioState>((set) => ({
  locale: detectInitialLocale(),

  localTabs: [],
  activeTab: DEMO_SCORES[0],
  scoreTitle: DEMO_SCORES[0].title,
  scoreArtist: DEMO_SCORES[0].artist,
  scoreTempo: DEMO_SCORES[0].bpm ?? 92,
  scoreLoaded: false,
  isLoadingScore: true,
  errorMessage: null,

  sections: [],
  bookmarks: [],

  customSoundFonts: [],
  activeSoundFontId: 'builtin',
  soundFontProgress: 0,

  playerReady: false,
  isPlaying: false,
  currentTimeMs: 0,
  endTimeMs: 0,
  currentTick: 0,
  endTick: 0,
  currentBarIndex: 0,
  totalBars: 0,
  playbackSpeed: 1.0,
  masterVolume: 0.9,
  metronomeVolume: 0,
  countInVolume: 0,
  isLooping: false,
  hasSelectionRange: false,
  selectionStartBar: null,
  selectionEndBar: null,
  selectionStartTick: null,
  selectionEndTick: null,

  speedTrainer: {
    enabled: false,
    startSpeed: 0.6,
    targetSpeed: 1.0,
    stepPercent: 5,
    loopsPerStep: 2,
    completedLoopsInStep: 0,
  },

  backingTrack: { ...EMPTY_BACKING_TRACK },

  scaleOverlay: {
    enabled: false,
    rootPitchClass: 9, // A
    scaleId: 'minor-pentatonic',
  },

  practiceBeats: [],
  showWaitModePanel: false,

  tracks: [],
  activeNotes: [],
  fretboardTrackIndex: 0,

  zoom: 1.0,
  layoutMode: 'page',
  notationProfile: 'default',
  paperTheme: 'paper',
  showLibrary: typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  showMixer: false,
  showFretboard: true,
  showBackingPanel: false,
  showAlphaTexModal: false,
  showShortcutsModal: false,
  showTunerModal: false,
  showTranscribeModal: false,
  showCapoModal: false,
  showStatsModal: false,
  showPedalboardModal: false,
  showMidiModal: false,

  setLocale: (locale) => {
    try {
      window.localStorage.setItem('gp-tab-studio:locale', locale);
    } catch {
      // Ignore storage write errors
    }
    set({ locale });
  },
  toggleLocale: () =>
    set((state) => {
      const next: Locale = state.locale === 'zh' ? 'en' : 'zh';
      try {
        window.localStorage.setItem('gp-tab-studio:locale', next);
      } catch {
        // Ignore storage write errors
      }
      return { locale: next };
    }),

  setLocalTabs: (localTabs) => set({ localTabs }),
  setActiveTab: (activeTab) =>
    set({
      activeTab,
      errorMessage: null,
      isLoadingScore: true,
      currentTimeMs: 0,
      currentTick: 0,
      currentBarIndex: 0,
      activeNotes: [],
      sections: [],
      hasSelectionRange: false,
      selectionStartBar: null,
      selectionEndBar: null,
      selectionStartTick: null,
      selectionEndTick: null,
    }),
  setScoreMeta: ({ title, artist, tempo, totalBars, tracks, sections }) =>
    set((state) => ({
      scoreTitle: title || state.activeTab.title,
      scoreArtist: artist || state.activeTab.artist,
      scoreTempo: tempo || 120,
      totalBars,
      tracks,
      sections,
      fretboardTrackIndex:
        tracks.find((t) => t.selected && !t.isPercussion && t.stringCount > 0)?.index ?? 0,
      scoreLoaded: true,
      isLoadingScore: false,
      errorMessage: null,
    })),
  setBookmarks: (bookmarks) => set({ bookmarks }),
  setIsLoadingScore: (isLoadingScore) => set({ isLoadingScore }),
  setErrorMessage: (errorMessage) => set({ errorMessage, isLoadingScore: false }),

  setCustomSoundFonts: (customSoundFonts) => set({ customSoundFonts }),
  setActiveSoundFontId: (activeSoundFontId) => set({ activeSoundFontId }),
  setSoundFontProgress: (soundFontProgress) => set({ soundFontProgress }),

  setPlayerReady: (playerReady) => set({ playerReady }),
  setIsPlaying: (isPlaying) => set({ isPlaying }),
  setPosition: ({ currentTimeMs, endTimeMs, currentTick, endTick }) =>
    set({ currentTimeMs, endTimeMs, currentTick, endTick }),
  setCurrentBarIndex: (currentBarIndex) => set({ currentBarIndex }),
  setPlaybackSpeed: (playbackSpeed) =>
    set({ playbackSpeed: Math.max(0.25, Math.min(2.0, Number(playbackSpeed.toFixed(2)))) }),
  setMasterVolume: (masterVolume) => set({ masterVolume }),
  setMetronomeVolume: (metronomeVolume) => set({ metronomeVolume }),
  setCountInVolume: (countInVolume) => set({ countInVolume }),
  setIsLooping: (isLooping) => set({ isLooping }),
  setSelectionRange: ({ hasRange, startBar, endBar, startTick, endTick }) =>
    set({
      hasSelectionRange: hasRange,
      selectionStartBar: startBar,
      selectionEndBar: endBar,
      selectionStartTick: startTick,
      selectionEndTick: endTick,
    }),

  updateSpeedTrainer: (patch) =>
    set((state) => ({
      speedTrainer: { ...state.speedTrainer, ...patch },
    })),
  setBackingTrack: (patch) =>
    set((state) => ({
      backingTrack: { ...state.backingTrack, ...patch },
    })),
  resetBackingTrack: () => set({ backingTrack: { ...EMPTY_BACKING_TRACK } }),
  setScaleOverlay: (patch) =>
    set((state) => ({
      scaleOverlay: { ...state.scaleOverlay, ...patch },
    })),
  setPracticeBeats: (practiceBeats) => set({ practiceBeats }),
  toggleWaitModePanel: () => set((state) => ({ showWaitModePanel: !state.showWaitModePanel })),
  setShowWaitModePanel: (showWaitModePanel) => set({ showWaitModePanel }),

  setTracks: (tracks) => set({ tracks }),
  updateTrack: (index, patch) =>
    set((state) => ({
      tracks: state.tracks.map((t) => (t.index === index ? { ...t, ...patch } : t)),
    })),
  setActiveNotes: (activeNotes) => set({ activeNotes }),
  setFretboardTrackIndex: (fretboardTrackIndex) => set({ fretboardTrackIndex }),

  setZoom: (zoom) => set({ zoom: Math.max(0.6, Math.min(1.8, Number(zoom.toFixed(2)))) }),
  setLayoutMode: (layoutMode) => set({ layoutMode }),
  setNotationProfile: (notationProfile) => set({ notationProfile }),
  setPaperTheme: (paperTheme) => set({ paperTheme }),
  toggleLibrary: () => set((state) => ({ showLibrary: !state.showLibrary })),
  toggleMixer: () => set((state) => ({ showMixer: !state.showMixer })),
  toggleFretboard: () => set((state) => ({ showFretboard: !state.showFretboard })),
  toggleBackingPanel: () => set((state) => ({ showBackingPanel: !state.showBackingPanel })),
  setShowBackingPanel: (showBackingPanel) => set({ showBackingPanel }),
  setShowAlphaTexModal: (showAlphaTexModal) => set({ showAlphaTexModal }),
  setShowShortcutsModal: (showShortcutsModal) => set({ showShortcutsModal }),
  setShowTunerModal: (showTunerModal) => set({ showTunerModal }),
  setShowTranscribeModal: (showTranscribeModal) => set({ showTranscribeModal }),
  setShowCapoModal: (showCapoModal) => set({ showCapoModal }),
  setShowStatsModal: (showStatsModal) => set({ showStatsModal }),
  setShowPedalboardModal: (showPedalboardModal) => set({ showPedalboardModal }),
  togglePedalboardModal: () =>
    set((state) => ({ showPedalboardModal: !state.showPedalboardModal })),
  setShowMidiModal: (showMidiModal) => set({ showMidiModal }),
}));
