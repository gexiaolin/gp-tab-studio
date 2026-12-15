import { useCallback, useEffect, useRef } from 'react';
import {
  AlphaTabApi,
  LayoutMode,
  PlayerMode,
  ScrollMode,
  StaveProfile,
  model,
  synth,
} from '@coderline/alphatab';
import { useStudioStore } from '@/store/useStudioStore';
import { touchTabOpened } from '@/db/libraryDb';
import type { ActiveNote, ScorePaperTheme, StoredTab, TrackItem } from '@/types/tab';

function applyPaperThemeColors(api: AlphaTabApi, theme: ScorePaperTheme) {
  const res = api.settings.display.resources;
  if (theme === 'dark') {
    res.mainGlyphColor = new model.Color(232, 236, 244, 255);
    res.secondaryGlyphColor = new model.Color(156, 163, 175, 220);
    res.scoreInfoColor = new model.Color(244, 244, 245, 255);
    res.staffLineColor = new model.Color(82, 92, 114, 255);
    res.barSeparatorColor = new model.Color(113, 125, 150, 255);
    res.barNumberColor = new model.Color(251, 191, 36, 255);
  } else {
    res.mainGlyphColor = new model.Color(24, 24, 27, 255);
    res.secondaryGlyphColor = new model.Color(82, 82, 91, 180);
    res.scoreInfoColor = new model.Color(24, 24, 27, 255);
    res.staffLineColor = new model.Color(161, 161, 170, 255);
    res.barSeparatorColor = new model.Color(63, 63, 70, 255);
    res.barNumberColor = new model.Color(180, 83, 9, 255);
  }
}

function toLayoutMode(mode: 'page' | 'horizontal'): LayoutMode {
  return mode === 'horizontal' ? LayoutMode.Horizontal : LayoutMode.Page;
}

function toStaveProfile(profile: 'default' | 'tab' | 'score'): StaveProfile {
  if (profile === 'tab') return StaveProfile.Tab;
  if (profile === 'score') return StaveProfile.Score;
  return StaveProfile.ScoreTab;
}

function getDefaultSoundFontUrl(): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${base.endsWith('/') ? base : `${base}/`}soundfont/sonivox.sf2`;
}

function getFontDirectory(): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${base.endsWith('/') ? base : `${base}/`}font/`;
}

export interface AlphaTabController {
  playPause: () => void;
  stop: () => void;
  seekToTime: (timeMs: number) => void;
  seekToTick: (tick: number) => void;
  clearSelectionRange: () => void;
  toggleTrackSelection: (trackIndex: number) => void;
  selectSingleTrack: (trackIndex: number) => void;
  setTrackMute: (trackIndex: number, mute: boolean) => void;
  setTrackSolo: (trackIndex: number, solo: boolean) => void;
  setTrackVolume: (trackIndex: number, volume: number) => void;
  setTrackTranspose: (trackIndex: number, semitones: number) => void;
  applySoundFontData: (data: ArrayBuffer | null) => void;
  printScore: () => void;
  downloadMidi: () => void;
  reloadActiveTab: (tab: StoredTab) => void;
}

export function useAlphaTab(
  containerRef: React.RefObject<HTMLDivElement | null>,
  scrollElementRef: React.RefObject<HTMLDivElement | null>
): AlphaTabController {
  const apiRef = useRef<AlphaTabApi | null>(null);
  const loadedTabKeyRef = useRef<string>('');

  const activeTab = useStudioStore((s) => s.activeTab);
  const playbackSpeed = useStudioStore((s) => s.playbackSpeed);
  const masterVolume = useStudioStore((s) => s.masterVolume);
  const metronomeVolume = useStudioStore((s) => s.metronomeVolume);
  const countInVolume = useStudioStore((s) => s.countInVolume);
  const isLooping = useStudioStore((s) => s.isLooping);
  const zoom = useStudioStore((s) => s.zoom);
  const layoutMode = useStudioStore((s) => s.layoutMode);
  const notationProfile = useStudioStore((s) => s.notationProfile);
  const paperTheme = useStudioStore((s) => s.paperTheme);

  const loadTabIntoApi = useCallback((api: AlphaTabApi, tab: StoredTab) => {
    try {
      api.stop();
      api.playbackRange = null;
    } catch {
      // Player might not be ready yet during initial load
    }

    if (tab.format === 'tex' && tab.tex !== undefined) {
      api.tex(tab.tex);
    } else if (tab.data) {
      api.load(new Uint8Array(tab.data));
    } else {
      useStudioStore.getState().setErrorMessage('曲谱数据为空，请重新导入文件。');
    }
  }, []);

  // Initialize AlphaTabApi once on mount
  useEffect(() => {
    const container = containerRef.current;
    const scrollEl = scrollElementRef.current;
    if (!container || !scrollEl) return;

    const initialState = useStudioStore.getState();

    const api = new AlphaTabApi(container, {
      core: {
        fontDirectory: getFontDirectory(),
        useWorkers: true,
        engine: 'svg',
      },
      display: {
        scale: initialState.zoom,
        layoutMode: toLayoutMode(initialState.layoutMode),
        staveProfile: toStaveProfile(initialState.notationProfile),
        stretchForce: 0.85,
      },
      player: {
        playerMode: PlayerMode.EnabledSynthesizer,
        soundFont: getDefaultSoundFontUrl(),
        enableCursor: true,
        enableAnimatedBeatCursor: true,
        enableUserInteraction: true,
        enableElementHighlighting: true,
        scrollElement: scrollEl,
        scrollMode: ScrollMode.Continuous,
        scrollOffsetY: -60,
        scrollSpeed: 300,
      },
    });

    applyPaperThemeColors(api, initialState.paperTheme);
    api.updateSettings();
    apiRef.current = api;

    api.scoreLoaded.on((score) => {
      const store = useStudioStore.getState();
      const tracks: TrackItem[] = score.tracks.map((track, idx) => {
        const firstStaff = track.staves[0];
        const tuning = firstStaff?.tuning ? Array.from(firstStaff.tuning) : [];
        return {
          index: track.index,
          name: track.name || `音轨 ${idx + 1}`,
          shortName: track.shortName || `T${idx + 1}`,
          isPercussion: firstStaff?.isPercussion ?? false,
          stringCount: tuning.length,
          tuning,
          capo: firstStaff?.capo ?? 0,
          volume: 1.0,
          mute: track.playbackInfo?.isMute ?? false,
          solo: track.playbackInfo?.isSolo ?? false,
          transpose: firstStaff?.transpositionPitch ?? 0,
          selected: idx === 0,
        };
      });

      const title = score.title?.trim() || store.activeTab.title;
      const artist = score.artist?.trim() || store.activeTab.artist;
      const tempo = score.tempo || 120;

      store.setScoreMeta({
        title,
        artist,
        tempo,
        totalBars: score.masterBars.length,
        tracks,
      });

      // Persist parsed metadata for local IndexedDB tabs
      if (!store.activeTab.isDemo) {
        void touchTabOpened(store.activeTab.id, {
          title,
          artist,
          trackCount: tracks.length,
          bpm: tempo,
        });
      }
    });

    api.renderFinished.on(() => {
      useStudioStore.getState().setIsLoadingScore(false);
    });

    api.soundFontLoad.on((e) => {
      if (e.total > 0) {
        useStudioStore.getState().setSoundFontProgress(e.loaded / e.total);
      }
    });

    api.playerReady.on(() => {
      const store = useStudioStore.getState();
      api.masterVolume = store.masterVolume;
      api.playbackSpeed = store.playbackSpeed;
      api.metronomeVolume = store.metronomeVolume;
      api.countInVolume = store.countInVolume;
      api.isLooping = store.isLooping;
      store.setSoundFontProgress(1);
      store.setPlayerReady(true);
    });

    api.playerStateChanged.on((e) => {
      const playing = e.state === synth.PlayerState.Playing;
      const store = useStudioStore.getState();
      store.setIsPlaying(playing);
      if (!playing) {
        store.setActiveNotes([]);
      }
    });

    api.playerPositionChanged.on((e) => {
      useStudioStore.getState().setPosition({
        currentTimeMs: e.currentTime,
        endTimeMs: e.endTime,
        currentTick: e.currentTick,
        endTick: e.endTick,
      });
    });

    api.playedBeatChanged.on((beat) => {
      const store = useStudioStore.getState();
      if (beat?.voice?.bar) {
        store.setCurrentBarIndex(beat.voice.bar.index);
      }

      if (!beat || !beat.notes || beat.notes.length === 0) {
        store.setActiveNotes([]);
        return;
      }

      const staff = beat.voice?.bar?.staff;
      const trackIdx = staff?.track?.index ?? 0;
      const stringCount = staff?.tuning?.length || 6;

      const mapped: ActiveNote[] = [];
      for (const note of beat.notes) {
        if (!note.isStringed || note.fret < 0) continue;
        // alphaTab Note.string: 1 = lowest string, stringCount = highest string.
        // Convert to top-down 1-based guitar string numbering (1 = high E, 6 = low E).
        const topDownString = stringCount - note.string + 1;
        if (topDownString < 1 || topDownString > stringCount) continue;
        mapped.push({
          stringNumber: topDownString,
          fret: note.fret,
          midiValue: note.realValue,
          trackIndex: trackIdx,
          isDead: note.isDead,
          isGhost: note.isGhost,
          isBend: note.hasBend,
        });
      }
      store.setActiveNotes(mapped);
    });

    api.playbackRangeChanged.on((e) => {
      const store = useStudioStore.getState();
      const range = e.playbackRange;
      if (!range) {
        store.setSelectionRange({ hasRange: false, startBar: null, endBar: null });
        return;
      }

      let startBar: number | null = null;
      let endBar: number | null = null;
      if (api.score) {
        for (const mb of api.score.masterBars) {
          const mbStart = mb.start;
          const mbEnd = mb.start + mb.calculateDuration();
          if (startBar === null && mbEnd > range.startTick) {
            startBar = mb.index + 1;
          }
          if (mbStart < range.endTick) {
            endBar = mb.index + 1;
          }
        }
      }

      store.setSelectionRange({ hasRange: true, startBar, endBar });
      // Auto-enable looping when user drags an A-B section to practice
      if (!store.isLooping) {
        store.setIsLooping(true);
      }
    });

    api.playerFinished.on(() => {
      const store = useStudioStore.getState();
      const trainer = store.speedTrainer;
      if (!trainer.enabled || !store.isLooping) return;

      const nextLoops = trainer.completedLoopsInStep + 1;
      if (nextLoops >= trainer.loopsPerStep) {
        const nextSpeed = Math.min(
          trainer.targetSpeed,
          Number((store.playbackSpeed + trainer.stepPercent / 100).toFixed(2))
        );
        store.setPlaybackSpeed(nextSpeed);
        store.updateSpeedTrainer({ completedLoopsInStep: 0 });
      } else {
        store.updateSpeedTrainer({ completedLoopsInStep: nextLoops });
      }
    });

    api.error.on((err) => {
      useStudioStore
        .getState()
        .setErrorMessage(err?.message || '曲谱解析失败，请检查文件格式是否完整。');
    });

    // Load initial active tab immediately
    const tab = initialState.activeTab;
    loadedTabKeyRef.current = `${tab.id}:${tab.lastOpenedAt}:${tab.tex?.length ?? 0}`;
    loadTabIntoApi(api, tab);

    return () => {
      apiRef.current = null;
      try {
        api.destroy();
      } catch {
        // Ignore teardown race errors
      }
    };
  }, [containerRef, scrollElementRef, loadTabIntoApi]);

  // Reload whenever activeTab changes
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    const key = `${activeTab.id}:${activeTab.lastOpenedAt}:${activeTab.tex?.length ?? 0}`;
    if (loadedTabKeyRef.current === key) return;
    loadedTabKeyRef.current = key;
    loadTabIntoApi(api, activeTab);
  }, [activeTab, loadTabIntoApi]);

  // Sync player scalar properties
  useEffect(() => {
    if (apiRef.current) apiRef.current.playbackSpeed = playbackSpeed;
  }, [playbackSpeed]);

  useEffect(() => {
    if (apiRef.current) apiRef.current.masterVolume = masterVolume;
  }, [masterVolume]);

  useEffect(() => {
    if (apiRef.current) apiRef.current.metronomeVolume = metronomeVolume;
  }, [metronomeVolume]);

  useEffect(() => {
    if (apiRef.current) apiRef.current.countInVolume = countInVolume;
  }, [countInVolume]);

  useEffect(() => {
    if (apiRef.current) apiRef.current.isLooping = isLooping;
  }, [isLooping]);

  // Sync visual display settings
  useEffect(() => {
    const api = apiRef.current;
    if (!api || !api.score) return;
    api.settings.display.scale = zoom;
    api.settings.display.layoutMode = toLayoutMode(layoutMode);
    api.settings.display.staveProfile = toStaveProfile(notationProfile);
    applyPaperThemeColors(api, paperTheme);
    api.updateSettings();
    api.render();
  }, [zoom, layoutMode, notationProfile, paperTheme]);

  // Imperative actions
  const playPause = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    api.playPause();
  }, []);

  const stop = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    api.stop();
    useStudioStore.getState().setActiveNotes([]);
  }, []);

  const seekToTime = useCallback((timeMs: number) => {
    const api = apiRef.current;
    if (!api) return;
    api.timePosition = Math.max(0, timeMs);
  }, []);

  const seekToTick = useCallback((tick: number) => {
    const api = apiRef.current;
    if (!api) return;
    api.tickPosition = Math.max(0, tick);
  }, []);

  const clearSelectionRange = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    api.playbackRange = null;
    useStudioStore
      .getState()
      .setSelectionRange({ hasRange: false, startBar: null, endBar: null });
  }, []);

  const toggleTrackSelection = useCallback((trackIndex: number) => {
    const api = apiRef.current;
    if (!api || !api.score) return;
    const store = useStudioStore.getState();
    const nextTracks = store.tracks.map((t) =>
      t.index === trackIndex ? { ...t, selected: !t.selected } : t
    );
    // Keep at least one track rendered
    if (!nextTracks.some((t) => t.selected)) return;

    store.setTracks(nextTracks);
    const selectedModels = nextTracks
      .filter((t) => t.selected)
      .map((t) => api.score!.tracks[t.index])
      .filter(Boolean);
    api.renderTracks(selectedModels);
  }, []);

  const selectSingleTrack = useCallback((trackIndex: number) => {
    const api = apiRef.current;
    if (!api || !api.score) return;
    const store = useStudioStore.getState();
    const nextTracks = store.tracks.map((t) => ({
      ...t,
      selected: t.index === trackIndex,
    }));
    store.setTracks(nextTracks);
    const target = api.score.tracks[trackIndex];
    if (target) {
      api.renderTracks([target]);
      const targetMeta = nextTracks.find((t) => t.index === trackIndex);
      if (targetMeta && !targetMeta.isPercussion && targetMeta.stringCount > 0) {
        store.setFretboardTrackIndex(trackIndex);
      }
    }
  }, []);

  const setTrackMute = useCallback((trackIndex: number, mute: boolean) => {
    const api = apiRef.current;
    if (!api || !api.score) return;
    const track = api.score.tracks[trackIndex];
    if (!track) return;
    api.changeTrackMute([track], mute);
    useStudioStore.getState().updateTrack(trackIndex, { mute });
  }, []);

  const setTrackSolo = useCallback((trackIndex: number, solo: boolean) => {
    const api = apiRef.current;
    if (!api || !api.score) return;
    const track = api.score.tracks[trackIndex];
    if (!track) return;
    api.changeTrackSolo([track], solo);
    useStudioStore.getState().updateTrack(trackIndex, { solo });
  }, []);

  const setTrackVolume = useCallback((trackIndex: number, volume: number) => {
    const api = apiRef.current;
    if (!api || !api.score) return;
    const track = api.score.tracks[trackIndex];
    if (!track) return;
    api.changeTrackVolume([track], volume);
    useStudioStore.getState().updateTrack(trackIndex, { volume });
  }, []);

  const setTrackTranspose = useCallback((trackIndex: number, semitones: number) => {
    const api = apiRef.current;
    if (!api || !api.score) return;
    const track = api.score.tracks[trackIndex];
    if (!track) return;
    api.changeTrackTranspositionPitch([track], semitones);
    useStudioStore.getState().updateTrack(trackIndex, { transpose: semitones });
  }, []);

  const applySoundFontData = useCallback((data: ArrayBuffer | null) => {
    const api = apiRef.current;
    if (!api) return;
    if (data) {
      api.loadSoundFont(new Uint8Array(data), false);
    } else {
      api.loadSoundFontFromUrl(getDefaultSoundFontUrl(), false);
    }
  }, []);

  const printScore = useCallback(() => {
    apiRef.current?.print();
  }, []);

  const downloadMidi = useCallback(() => {
    apiRef.current?.downloadMidi();
  }, []);

  const reloadActiveTab = useCallback(
    (tab: StoredTab) => {
      const api = apiRef.current;
      if (!api) return;
      loadedTabKeyRef.current = `${tab.id}:${tab.lastOpenedAt}:${tab.tex?.length ?? 0}`;
      loadTabIntoApi(api, tab);
    },
    [loadTabIntoApi]
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const store = useStudioStore.getState();
      if (store.showAlphaTexModal) return;

      if (e.code === 'Space') {
        e.preventDefault();
        playPause();
      } else if (e.key === 'l' || e.key === 'L') {
        store.setIsLooping(!store.isLooping);
      } else if (e.key === 'm' || e.key === 'M') {
        store.setMetronomeVolume(store.metronomeVolume > 0 ? 0 : 1);
      } else if (e.key === 'c' || e.key === 'C') {
        store.setCountInVolume(store.countInVolume > 0 ? 0 : 1);
      } else if (e.key === 'f' || e.key === 'F') {
        store.toggleFretboard();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekToTime(Math.max(0, store.currentTimeMs - 5000));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekToTime(Math.min(store.endTimeMs, store.currentTimeMs + 5000));
      } else if (e.key === '-' || e.key === '_') {
        store.setPlaybackSpeed(store.playbackSpeed - 0.05);
      } else if (e.key === '=' || e.key === '+') {
        store.setPlaybackSpeed(store.playbackSpeed + 0.05);
      } else if (e.key === 'Escape') {
        if (store.showShortcutsModal) {
          store.setShowShortcutsModal(false);
        } else if (store.hasSelectionRange) {
          clearSelectionRange();
        } else {
          stop();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [playPause, stop, seekToTime, clearSelectionRange]);

  return {
    playPause,
    stop,
    seekToTime,
    seekToTick,
    clearSelectionRange,
    toggleTrackSelection,
    selectSingleTrack,
    setTrackMute,
    setTrackSolo,
    setTrackVolume,
    setTrackTranspose,
    applySoundFontData,
    printScore,
    downloadMidi,
    reloadActiveTab,
  };
}
