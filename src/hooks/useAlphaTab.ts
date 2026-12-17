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
import {
  getTabPreferences,
  listBookmarksForTab,
  saveTabPreferences,
  touchTabOpened,
} from '@/db/libraryDb';
import type {
  ActiveNote,
  PracticeBeatNote,
  PracticeBeatTarget,
  ScorePaperTheme,
  SectionMarker,
  StoredTab,
  TabPreferences,
  TrackItem,
  TrackPref,
} from '@/types/tab';
import { fetchBuiltinBaseSoundFont } from '@/audio/rustSoundFontGenerator';
import { midiToNoteName } from '@/utils/music';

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

function extractSections(score: model.Score): SectionMarker[] {
  const masterBars = score.masterBars;
  if (!masterBars || masterBars.length === 0) return [];

  const raw: {
    marker: string;
    text: string;
    barIndex: number;
    startTick: number;
  }[] = [];

  for (const mb of masterBars) {
    if (mb.isSectionStart && mb.section) {
      const marker = mb.section.marker?.trim() || '';
      const text = mb.section.text?.trim() || '';
      if (marker || text) {
        raw.push({
          marker,
          text: text || marker,
          barIndex: mb.index,
          startTick: mb.start,
        });
      }
    }
  }

  if (raw.length === 0) return [];

  const lastBar = masterBars[masterBars.length - 1];
  const scoreEndTick = lastBar.start + lastBar.calculateDuration();

  return raw.map((item, idx) => {
    const next = raw[idx + 1];
    const endBar = next ? next.barIndex : masterBars.length;
    const endTick = next ? next.startTick : scoreEndTick;
    return {
      index: idx,
      marker: item.marker,
      text: item.text,
      startBar: item.barIndex + 1,
      endBar: Math.max(item.barIndex + 1, endBar),
      startTick: item.startTick,
      endTick: Math.max(item.startTick + 1, endTick),
    };
  });
}

function extractPracticeBeats(score: model.Score, trackIndex: number): PracticeBeatTarget[] {
  const track = score.tracks[trackIndex] ?? score.tracks[0];
  if (!track || !track.staves || track.staves.length === 0) return [];

  const staff = track.staves[0];
  if (staff.isPercussion) return [];
  const stringCount = staff.tuning?.length || 6;

  const byTick = new Map<number, PracticeBeatTarget>();

  for (const bar of staff.bars) {
    for (const voice of bar.voices) {
      if (voice.isEmpty) continue;
      for (const beat of voice.beats) {
        if (!beat.notes || beat.notes.length === 0) continue;

        const playableNotes: PracticeBeatNote[] = [];
        for (const note of beat.notes) {
          if (note.isTieDestination || note.isDead) continue;
          if (!note.isStringed || note.fret < 0) continue;
          const topDownString = stringCount - note.string + 1;
          if (topDownString < 1 || topDownString > stringCount) continue;
          playableNotes.push({
            midiValue: note.realValue,
            stringNumber: topDownString,
            fret: note.fret,
            noteName: midiToNoteName(note.realValue, true),
          });
        }

        if (playableNotes.length === 0) continue;

        const tick = beat.absolutePlaybackStart;
        const existing = byTick.get(tick);
        if (existing) {
          for (const n of playableNotes) {
            if (!existing.notes.some((e) => e.stringNumber === n.stringNumber && e.fret === n.fret)) {
              existing.notes.push(n);
            }
          }
          if (!existing.chordName && beat.chord?.name) {
            existing.chordName = beat.chord.name;
          }
        } else {
          byTick.set(tick, {
            index: 0,
            barIndex: bar.index,
            barNumber: bar.index + 1,
            tick,
            trackIndex: track.index,
            chordName: beat.chord?.name || undefined,
            notes: playableNotes,
          });
        }
      }
    }
  }

  return Array.from(byTick.values())
    .sort((a, b) => a.tick - b.tick)
    .map((item, idx) => ({ ...item, index: idx }));
}

export interface AlphaTabController {
  playPause: () => void;
  stop: () => void;
  seekToTime: (timeMs: number) => void;
  seekToTick: (tick: number) => void;
  playBeatAtTick: (trackIndex: number, tick: number) => void;
  setPlaybackRange: (
    startTick: number,
    endTick: number,
    options?: { enableLoop?: boolean; speed?: number }
  ) => void;
  clearSelectionRange: () => void;
  toggleTrackSelection: (trackIndex: number) => void;
  selectSingleTrack: (trackIndex: number) => void;
  setTrackMute: (trackIndex: number, mute: boolean) => void;
  setTrackSolo: (trackIndex: number, solo: boolean) => void;
  setTrackVolume: (trackIndex: number, volume: number) => void;
  setTrackTranspose: (trackIndex: number, semitones: number) => void;
  applySoundFontData: (
    data: ArrayBuffer | null,
    options?: { layerOnBuiltin?: boolean }
  ) => Promise<void>;
  printScore: () => void;
  downloadMidi: () => void;
  reloadActiveTab: (tab: StoredTab) => void;
  getActiveScore: () => model.Score | null;
}

export function useAlphaTab(
  containerRef: React.RefObject<HTMLDivElement | null>,
  scrollElementRef: React.RefObject<HTMLDivElement | null>,
  options?: { onPrefsRestored?: (speedPercent: number) => void }
): AlphaTabController {
  const apiRef = useRef<AlphaTabApi | null>(null);
  const loadedTabKeyRef = useRef<string>('');
  const restoringPrefsRef = useRef<boolean>(false);
  const onPrefsRestoredRef = useRef(options?.onPrefsRestored);
  onPrefsRestoredRef.current = options?.onPrefsRestored;

  const activeTab = useStudioStore((s) => s.activeTab);
  const scoreLoaded = useStudioStore((s) => s.scoreLoaded);
  const playbackSpeed = useStudioStore((s) => s.playbackSpeed);
  const masterVolume = useStudioStore((s) => s.masterVolume);
  const metronomeVolume = useStudioStore((s) => s.metronomeVolume);
  const countInVolume = useStudioStore((s) => s.countInVolume);
  const isLooping = useStudioStore((s) => s.isLooping);
  const zoom = useStudioStore((s) => s.zoom);
  const layoutMode = useStudioStore((s) => s.layoutMode);
  const notationProfile = useStudioStore((s) => s.notationProfile);
  const paperTheme = useStudioStore((s) => s.paperTheme);
  const tracks = useStudioStore((s) => s.tracks);
  const fretboardTrackIndex = useStudioStore((s) => s.fretboardTrackIndex);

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
      const tabId = store.activeTab.id;
      const baseTracks: TrackItem[] = score.tracks.map((track, idx) => {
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

      const sections = extractSections(score);
      const title = score.title?.trim() || store.activeTab.title;
      const artist = score.artist?.trim() || store.activeTab.artist;
      const tempo = score.tempo || 120;

      store.setScoreMeta({
        title,
        artist,
        tempo,
        totalBars: score.masterBars.length,
        tracks: baseTracks,
        sections,
      });

      const defaultFretIdx =
        baseTracks.find((t) => t.selected && !t.isPercussion && t.stringCount > 0)?.index ?? 0;
      store.setPracticeBeats(extractPracticeBeats(score, defaultFretIdx));

      // Persist parsed metadata for local IndexedDB tabs
      if (!store.activeTab.isDemo) {
        void touchTabOpened(tabId, {
          title,
          artist,
          trackCount: baseTracks.length,
          bpm: tempo,
        });
      }

      // Hydrate bookmarks & saved per-tab practice preferences
      void (async () => {
        try {
          const [bookmarks, savedPrefs] = await Promise.all([
            listBookmarksForTab(tabId),
            getTabPreferences(tabId),
          ]);

          // Guard against rapid tab switches
          if (useStudioStore.getState().activeTab.id !== tabId || apiRef.current !== api) {
            return;
          }

          useStudioStore.getState().setBookmarks(bookmarks);

          if (savedPrefs) {
            restoringPrefsRef.current = true;
            try {
              const cur = useStudioStore.getState();
              if (Number.isFinite(savedPrefs.playbackSpeed)) {
                cur.setPlaybackSpeed(savedPrefs.playbackSpeed);
              }
              if (Number.isFinite(savedPrefs.zoom) && Math.abs(savedPrefs.zoom - cur.zoom) > 0.01) {
                cur.setZoom(savedPrefs.zoom);
              }

              const validSelected = (savedPrefs.selectedTrackIndexes ?? []).filter(
                (i) => i >= 0 && i < score.tracks.length
              );
              const selectedSet = new Set(validSelected.length > 0 ? validSelected : [0]);

              const restoredTracks: TrackItem[] = baseTracks.map((tr) => {
                const pref = savedPrefs.trackStates?.[tr.index];
                const merged: TrackItem = {
                  ...tr,
                  selected: selectedSet.has(tr.index),
                  volume: pref?.volume ?? tr.volume,
                  mute: pref?.mute ?? tr.mute,
                  solo: pref?.solo ?? tr.solo,
                  transpose: pref?.transpose ?? tr.transpose,
                };
                const modelTrack = score.tracks[tr.index];
                if (modelTrack && pref) {
                  if (pref.volume !== 1.0) api.changeTrackVolume([modelTrack], pref.volume);
                  if (pref.mute) api.changeTrackMute([modelTrack], true);
                  if (pref.solo) api.changeTrackSolo([modelTrack], true);
                  if (pref.transpose !== 0) {
                    api.changeTrackTranspositionPitch([modelTrack], pref.transpose);
                  }
                }
                return merged;
              });

              cur.setTracks(restoredTracks);
              if (validSelected.length > 0 && !(validSelected.length === 1 && validSelected[0] === 0)) {
                const models = validSelected.map((i) => score.tracks[i]).filter(Boolean);
                if (models.length > 0) {
                  api.renderTracks(models);
                }
              }

              if (Math.abs(savedPrefs.playbackSpeed - 1.0) > 0.01) {
                onPrefsRestoredRef.current?.(Math.round(savedPrefs.playbackSpeed * 100));
              }
            } finally {
              window.setTimeout(() => {
                restoringPrefsRef.current = false;
              }, 350);
            }
          }
        } catch {
          // IndexedDB unavailable in private mode
        }
      })();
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
        store.setSelectionRange({
          hasRange: false,
          startBar: null,
          endBar: null,
          startTick: null,
          endTick: null,
        });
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

      store.setSelectionRange({
        hasRange: true,
        startBar,
        endBar,
        startTick: range.startTick,
        endTick: range.endTick,
      });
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

  // Debounced auto-save of per-tab practice memory (speed, zoom, track states)
  useEffect(() => {
    if (!scoreLoaded || restoringPrefsRef.current || tracks.length === 0) return;
    const tabId = activeTab.id;
    if (tabId.startsWith('preview-tex-')) return;

    const timer = window.setTimeout(() => {
      const trackStates: Record<number, TrackPref> = {};
      const selectedTrackIndexes: number[] = [];
      for (const tr of tracks) {
        if (tr.selected) selectedTrackIndexes.push(tr.index);
        trackStates[tr.index] = {
          volume: tr.volume,
          mute: tr.mute,
          solo: tr.solo,
          transpose: tr.transpose,
        };
      }
      const prefs: TabPreferences = {
        tabId,
        playbackSpeed,
        zoom,
        selectedTrackIndexes,
        trackStates,
        updatedAt: Date.now(),
      };
      void saveTabPreferences(prefs).catch(() => {
        // Ignore IndexedDB write failures in private browsing
      });
    }, 500);

    return () => window.clearTimeout(timer);
  }, [activeTab.id, scoreLoaded, playbackSpeed, zoom, tracks]);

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

  // Re-extract Wait Mode practice beats when focused fretboard track changes
  useEffect(() => {
    const api = apiRef.current;
    if (!api || !api.score) return;
    useStudioStore
      .getState()
      .setPracticeBeats(extractPracticeBeats(api.score, fretboardTrackIndex));
  }, [fretboardTrackIndex, scoreLoaded]);

  // Imperative actions
  const playPause = useCallback(() => {
    apiRef.current?.playPause();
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

  const playBeatAtTick = useCallback((trackIndex: number, tick: number) => {
    const api = apiRef.current;
    if (!api || !api.score) return;
    const track = api.score.tracks[trackIndex] ?? api.score.tracks[0];
    const staff = track?.staves?.[0];
    if (!staff) return;
    for (const bar of staff.bars) {
      for (const voice of bar.voices) {
        for (const beat of voice.beats) {
          if (beat.absolutePlaybackStart === tick && beat.notes.length > 0) {
            try {
              api.playBeat(beat);
            } catch {
              // Ignore if synth isn't ready
            }
            return;
          }
        }
      }
    }
  }, []);

  const setPlaybackRange = useCallback(
    (
      startTick: number,
      endTick: number,
      opts?: { enableLoop?: boolean; speed?: number }
    ) => {
      const api = apiRef.current;
      if (!api) return;
      const store = useStudioStore.getState();
      if (opts?.speed !== undefined) {
        store.setPlaybackSpeed(opts.speed);
      }
      if (opts?.enableLoop) {
        store.setIsLooping(true);
      }
      api.playbackRange = { startTick, endTick };
      api.tickPosition = Math.max(0, startTick);
    },
    []
  );

  const clearSelectionRange = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    api.playbackRange = null;
    useStudioStore.getState().setSelectionRange({
      hasRange: false,
      startBar: null,
      endBar: null,
      startTick: null,
      endTick: null,
    });
  }, []);

  const toggleTrackSelection = useCallback((trackIndex: number) => {
    const api = apiRef.current;
    if (!api || !api.score) return;
    const store = useStudioStore.getState();
    const nextTracks = store.tracks.map((t) =>
      t.index === trackIndex ? { ...t, selected: !t.selected } : t
    );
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

  const applySoundFontData = useCallback(
    async (data: ArrayBuffer | null, options?: { layerOnBuiltin?: boolean }) => {
      const api = apiRef.current;
      if (!api) return;
      if (!data) {
        api.loadSoundFontFromUrl(getDefaultSoundFontUrl(), false);
        return;
      }
      if (options?.layerOnBuiltin) {
        // Load Sonivox GM base first so Drums/Piano/Strings/Metronome remain intact,
        // then layer our Rust Physical Guitar/Bass SF2 on top (alphaTab resolves presets last-wins!).
        const baseSf2 = await fetchBuiltinBaseSoundFont();
        if (apiRef.current !== api) return;
        if (baseSf2) {
          api.loadSoundFont(new Uint8Array(baseSf2), false);
          api.loadSoundFont(new Uint8Array(data), true);
          return;
        }
      }
      api.loadSoundFont(new Uint8Array(data), false);
    },
    []
  );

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

  const getActiveScore = useCallback(() => {
    return apiRef.current?.score ?? null;
  }, []);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const store = useStudioStore.getState();

      // Always allow Escape to dismiss any open modal cleanly (even when an input has focus)
      if (e.key === 'Escape') {
        if (store.showAlphaTexModal) {
          store.setShowAlphaTexModal(false);
        } else if (store.showPedalboardModal) {
          store.setShowPedalboardModal(false);
        } else if (store.showMidiModal) {
          store.setShowMidiModal(false);
        } else if (store.showTunerModal) {
          store.setShowTunerModal(false);
        } else if (store.showTranscribeModal) {
          store.setShowTranscribeModal(false);
        } else if (store.showCapoModal) {
          store.setShowCapoModal(false);
        } else if (store.showStatsModal) {
          store.setShowStatsModal(false);
        } else if (store.showShortcutsModal) {
          store.setShowShortcutsModal(false);
        } else if (store.hasSelectionRange) {
          clearSelectionRange();
        } else {
          stop();
        }
        return;
      }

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

      // Prevent stacking modals on top of each other; allow each toggle key to close its own modal
      const anyOtherModalOpen = (
        except?: 'tuner' | 'pedalboard' | 'shortcuts'
      ) =>
        store.showAlphaTexModal ||
        store.showMidiModal ||
        store.showTranscribeModal ||
        store.showCapoModal ||
        store.showStatsModal ||
        (except !== 'tuner' && store.showTunerModal) ||
        (except !== 'pedalboard' && store.showPedalboardModal) ||
        (except !== 'shortcuts' && store.showShortcutsModal);

      if ((e.key === 't' || e.key === 'T') && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (anyOtherModalOpen('tuner')) return;
        e.preventDefault();
        store.setShowTunerModal(!store.showTunerModal);
        return;
      }

      if ((e.key === 'p' || e.key === 'P') && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (anyOtherModalOpen('pedalboard')) return;
        e.preventDefault();
        store.togglePedalboardModal();
        return;
      }

      if (e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (anyOtherModalOpen('shortcuts')) return;
        e.preventDefault();
        store.setShowShortcutsModal(!store.showShortcutsModal);
        return;
      }

      if (anyOtherModalOpen()) {
        return;
      }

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
      } else if (e.key === 'b' || e.key === 'B') {
        store.toggleBackingPanel();
      } else if (e.key === 'w' || e.key === 'W') {
        store.toggleWaitModePanel();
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
    playBeatAtTick,
    setPlaybackRange,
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
    getActiveScore,
  };
}
