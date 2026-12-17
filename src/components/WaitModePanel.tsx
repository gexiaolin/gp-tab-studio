import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Flame,
  Mic,
  MicOff,
  RotateCcw,
  SkipBack,
  SkipForward,
  Target,
  Trophy,
  Volume2,
  X,
} from 'lucide-react';
import { recordPracticeSession } from '@/db/libraryDb';
import { toLocalDateKey } from '@/hooks/usePracticeTracker';
import { useI18n } from '@/i18n/useI18n';
import { useStudioStore } from '@/store/useStudioStore';
import type { ActiveNote, PracticeBeatTarget, WaitModeTolerance } from '@/types/tab';
import {
  centsBetween,
  detectPitchYin,
  frequencyToPitchInfo,
  midiToFrequency,
  warmupPitchWasm,
} from '@/utils/pitchDetector';

interface WaitModePanelProps {
  onFocusTick: (tick: number) => void;
  onPlayTargetBeat: (trackIndex: number, tick: number) => void;
  onPauseScorePlayback: () => void;
}

const TOLERANCE_CENTS: Record<WaitModeTolerance, number> = {
  strict: 25,
  normal: 40,
  relaxed: 55,
};

function evaluateBeatMatch(
  detectedFreq: number,
  target: PracticeBeatTarget,
  maxCents: number
): { matched: boolean; bestCents: number; closestNoteName: string } {
  const isChord = target.notes.length > 1;
  let bestAbsCents = Number.POSITIVE_INFINITY;
  let bestCents = 0;
  let closestNoteName = target.notes[0]?.noteName ?? '';

  for (const note of target.notes) {
    const exactTargetFreq = midiToFrequency(note.midiValue);
    let cents = centsBetween(detectedFreq, exactTargetFreq);

    // For strummed chords or acoustic overtones, also allow exact pitch-class match ±1 octave
    if (isChord && Math.abs(cents) > maxCents) {
      const octUp = centsBetween(detectedFreq, exactTargetFreq * 2);
      const octDown = centsBetween(detectedFreq, exactTargetFreq * 0.5);
      if (Math.abs(octUp) < Math.abs(cents)) cents = octUp;
      if (Math.abs(octDown) < Math.abs(cents)) cents = octDown;
    }

    if (Math.abs(cents) < bestAbsCents) {
      bestAbsCents = Math.abs(cents);
      bestCents = cents;
      closestNoteName = note.noteName;
    }
  }

  return {
    matched: bestAbsCents <= maxCents,
    bestCents,
    closestNoteName,
  };
}

export function WaitModePanel({
  onFocusTick,
  onPlayTargetBeat,
  onPauseScorePlayback,
}: WaitModePanelProps) {
  const { locale } = useI18n();
  const isZh = locale === 'zh';

  const showWaitModePanel = useStudioStore((s) => s.showWaitModePanel);
  const toggleWaitModePanel = useStudioStore((s) => s.toggleWaitModePanel);
  const practiceBeats = useStudioStore((s) => s.practiceBeats);
  const hasSelectionRange = useStudioStore((s) => s.hasSelectionRange);
  const selectionStartTick = useStudioStore((s) => s.selectionStartTick);
  const selectionEndTick = useStudioStore((s) => s.selectionEndTick);
  const selectionStartBar = useStudioStore((s) => s.selectionStartBar);
  const selectionEndBar = useStudioStore((s) => s.selectionEndBar);
  const isLooping = useStudioStore((s) => s.isLooping);
  const activeTabId = useStudioStore((s) => s.activeTab.id);

  // Scoped beat list (honors A-B selection range automatically!)
  const scopedBeats = useMemo(() => {
    if (
      hasSelectionRange &&
      selectionStartTick !== null &&
      selectionEndTick !== null &&
      selectionEndTick > selectionStartTick
    ) {
      const filtered = practiceBeats.filter(
        (b) => b.tick >= selectionStartTick && b.tick < selectionEndTick
      );
      if (filtered.length > 0) return filtered;
    }
    return practiceBeats;
  }, [practiceBeats, hasSelectionRange, selectionStartTick, selectionEndTick]);

  const [stepIdx, setStepIdx] = useState(0);
  const [tolerance, setTolerance] = useState<WaitModeTolerance>('normal');
  const [autoPreviewSound, setAutoPreviewSound] = useState(false);

  const [isListening, setIsListening] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [detectedLabel, setDetectedLabel] = useState<string | null>(null);
  const [detectedCents, setDetectedCents] = useState<number | null>(null);
  const [hitFlash, setHitFlash] = useState(false);

  // Session Stats
  const [hits, setHits] = useState(0);
  const [skips, setSkips] = useState(0);
  const [streak, setStreak] = useState(0);
  const [bestStreak, setBestStreak] = useState(0);
  const [roundsCompleted, setRoundsCompleted] = useState(0);
  const [sessionCompleted, setSessionCompleted] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const sessionStartRef = useRef<number | null>(null);
  const hitsInSegmentRef = useRef<number>(0);

  const flushWaitPracticeSession = useCallback(() => {
    if (sessionStartRef.current === null || hitsInSegmentRef.current === 0) return;
    const elapsed = Math.round((Date.now() - sessionStartRef.current) / 1000);
    sessionStartRef.current = null;
    hitsInSegmentRef.current = 0;
    if (elapsed < 3) return;
    const store = useStudioStore.getState();
    void recordPracticeSession({
      id: `ps-wait-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      tabId: store.activeTab.id,
      tabTitle: store.scoreTitle || store.activeTab.title,
      dateKey: toLocalDateKey(),
      durationSec: elapsed,
      maxSpeedPercent: Math.round(store.playbackSpeed * 100),
      mode: 'wait',
      createdAt: Date.now(),
    }).catch(() => {});
  }, []);

  // Audio refs for live YIN pitch detection
  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const recentFreqsRef = useRef<number[]>([]);
  const stableMatchFramesRef = useRef<number>(0);
  const cooldownUntilRef = useRef<number>(0);

  // Live state refs read inside requestAnimationFrame loop
  const scopedBeatsRef = useRef(scopedBeats);
  scopedBeatsRef.current = scopedBeats;
  const stepIdxRef = useRef(stepIdx);
  stepIdxRef.current = stepIdx;
  const toleranceRef = useRef(tolerance);
  toleranceRef.current = tolerance;
  const isLoopingRef = useRef(isLooping);
  isLoopingRef.current = isLooping;
  const sessionCompletedRef = useRef(sessionCompleted);
  sessionCompletedRef.current = sessionCompleted;

  const currentTarget = scopedBeats[stepIdx] ?? null;

  const syncTargetToScoreAndFretboard = useCallback(
    (target: PracticeBeatTarget | null, playAudioHint = false) => {
      const store = useStudioStore.getState();
      if (!target) {
        store.setActiveNotes([]);
        return;
      }
      store.setCurrentBarIndex(target.barIndex);
      const fretNotes: ActiveNote[] = target.notes.map((n) => ({
        stringNumber: n.stringNumber,
        fret: n.fret,
        midiValue: n.midiValue,
        trackIndex: target.trackIndex,
      }));
      store.setActiveNotes(fretNotes);
      onFocusTick(target.tick);
      if (playAudioHint) {
        onPlayTargetBeat(target.trackIndex, target.tick);
      }
    },
    [onFocusTick, onPlayTargetBeat]
  );

  // Reset session when score or A-B scope changes
  const resetSession = useCallback(() => {
    setStepIdx(0);
    setHits(0);
    setSkips(0);
    setStreak(0);
    setBestStreak(0);
    setRoundsCompleted(0);
    setSessionCompleted(false);
    setElapsedSec(0);
    sessionStartRef.current = Date.now();
    hitsInSegmentRef.current = 0;
    stableMatchFramesRef.current = 0;
    cooldownUntilRef.current = performance.now() + 250;

    if (showWaitModePanel && scopedBeats.length > 0) {
      syncTargetToScoreAndFretboard(scopedBeats[0], false);
    }
  }, [showWaitModePanel, scopedBeats, syncTargetToScoreAndFretboard]);

  useEffect(() => {
    if (!showWaitModePanel) return;
    resetSession();
  }, [showWaitModePanel, activeTabId, selectionStartTick, selectionEndTick, resetSession]);

  const stopMicrophone = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const tr of streamRef.current.getTracks()) tr.stop();
      streamRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      void audioCtxRef.current.close();
      audioCtxRef.current = null;
    }
    recentFreqsRef.current = [];
    stableMatchFramesRef.current = 0;
    setIsListening(false);
    setDetectedLabel(null);
    setDetectedCents(null);
  }, []);

  useEffect(() => {
    if (showWaitModePanel) {
      void warmupPitchWasm();
      return () => {
        flushWaitPracticeSession();
        stopMicrophone();
      };
    }
    flushWaitPracticeSession();
    stopMicrophone();
    setMicError(null);
    return undefined;
  }, [showWaitModePanel, stopMicrophone, flushWaitPracticeSession]);

  const advanceBeat = useCallback(
    (wasHit: boolean) => {
      const beats = scopedBeatsRef.current;
      if (beats.length === 0) return;

      if (sessionStartRef.current === null) {
        sessionStartRef.current = Date.now();
      }

      if (wasHit) {
        hitsInSegmentRef.current += 1;
        setHits((h) => h + 1);
        setStreak((prev) => {
          const next = prev + 1;
          setBestStreak((b) => Math.max(b, next));
          return next;
        });
        setHitFlash(true);
        window.setTimeout(() => setHitFlash(false), 260);
      } else {
        setSkips((s) => s + 1);
        setStreak(0);
      }

      const cur = stepIdxRef.current;
      const nextIdx = cur + 1;
      cooldownUntilRef.current = performance.now() + 280;
      stableMatchFramesRef.current = 0;

      if (nextIdx >= beats.length) {
        if (isLoopingRef.current) {
          flushWaitPracticeSession();
          sessionStartRef.current = Date.now();
          setRoundsCompleted((r) => r + 1);
          setStepIdx(0);
          syncTargetToScoreAndFretboard(beats[0], autoPreviewSound);
        } else {
          const elapsed = sessionStartRef.current
            ? Math.max(1, Math.round((Date.now() - sessionStartRef.current) / 1000))
            : 1;
          flushWaitPracticeSession();
          setElapsedSec(elapsed);
          setSessionCompleted(true);
          stopMicrophone();
        }
      } else {
        setStepIdx(nextIdx);
        syncTargetToScoreAndFretboard(beats[nextIdx], autoPreviewSound);
      }
    },
    [autoPreviewSound, flushWaitPracticeSession, stopMicrophone, syncTargetToScoreAndFretboard]
  );

  const stepBackward = useCallback(() => {
    if (scopedBeats.length === 0) return;
    setSessionCompleted(false);
    const prevIdx = Math.max(0, stepIdx - 1);
    setStepIdx(prevIdx);
    syncTargetToScoreAndFretboard(scopedBeats[prevIdx], false);
  }, [scopedBeats, stepIdx, syncTargetToScoreAndFretboard]);

  const startMicrophone = useCallback(async () => {
    setMicError(null);
    if (scopedBeats.length === 0) return;

    if (!navigator.mediaDevices?.getUserMedia) {
      setMicError(
        isZh
          ? '当前环境无法访问麦克风，您仍可使用「听目标音」与「确认下一拍 (Enter)」逐拍慢练。'
          : 'Microphone unavailable here. You can still use "Hear Note" and "Step Next (Enter)" to drill beat-by-beat.'
      );
      return;
    }

    onPauseScorePlayback();
    if (sessionCompleted) {
      resetSession();
    } else if (currentTarget) {
      syncTargetToScoreAndFretboard(currentTarget, false);
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      streamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 4096;
      source.connect(analyser);

      const timeBuffer = new Float32Array(analyser.fftSize);
      setIsListening(true);
      sessionStartRef.current = sessionStartRef.current ?? Date.now();

      const tick = () => {
        if (sessionCompletedRef.current) return;

        analyser.getFloatTimeDomainData(timeBuffer);
        const result = detectPitchYin(timeBuffer, ctx.sampleRate, {
          minRms: 0.015,
          threshold: 0.15,
        });

        if (result && result.clarity > 0.72) {
          const hist = recentFreqsRef.current;
          hist.push(result.frequency);
          if (hist.length > 3) hist.shift();
          const sorted = [...hist].sort((a, b) => a - b);
          const medianFreq = sorted[Math.floor(sorted.length / 2)];

          const pitch = frequencyToPitchInfo(medianFreq);
          setDetectedLabel(`${pitch.noteName}${pitch.octave}`);

          const target = scopedBeatsRef.current[stepIdxRef.current];
          if (target && performance.now() >= cooldownUntilRef.current) {
            const maxCents = TOLERANCE_CENTS[toleranceRef.current];
            const evalRes = evaluateBeatMatch(medianFreq, target, maxCents);
            setDetectedCents(evalRes.bestCents);

            if (evalRes.matched) {
              stableMatchFramesRef.current += 1;
              if (stableMatchFramesRef.current >= 3) {
                advanceBeat(true);
              }
            } else {
              stableMatchFramesRef.current = Math.max(0, stableMatchFramesRef.current - 1);
            }
          }
        } else {
          if (recentFreqsRef.current.length > 0) recentFreqsRef.current.shift();
          stableMatchFramesRef.current = 0;
          if (recentFreqsRef.current.length === 0) {
            setDetectedLabel(null);
            setDetectedCents(null);
          }
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    } catch {
      setMicError(
        isZh
          ? '麦克风权限被拒绝，请在浏览器或系统设置中允许访问；您仍可点击「确认下一拍」逐拍练琴。'
          : 'Microphone access denied. Check OS/browser permissions, or use manual step buttons below.'
      );
      stopMicrophone();
    }
  }, [
    scopedBeats.length,
    isZh,
    onPauseScorePlayback,
    sessionCompleted,
    resetSession,
    currentTarget,
    syncTargetToScoreAndFretboard,
    advanceBeat,
    stopMicrophone,
  ]);

  // Enter key & MIDI footswitch custom event advance beat manually when Wait Mode panel is visible
  useEffect(() => {
    if (!showWaitModePanel) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT' ||
          el.tagName === 'BUTTON')
      ) {
        return;
      }
      if (e.key === 'Enter' && !sessionCompleted) {
        e.preventDefault();
        advanceBeat(true);
      }
    };
    const onMidiNext = () => {
      if (!sessionCompletedRef.current) {
        advanceBeat(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('gp-tab-studio:wait-mode-next', onMidiNext);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('gp-tab-studio:wait-mode-next', onMidiNext);
    };
  }, [showWaitModePanel, sessionCompleted, advanceBeat]);

  if (!showWaitModePanel) return null;

  const totalAttempts = hits + skips;
  const accuracyPct = totalAttempts > 0 ? Math.round((hits / totalAttempts) * 100) : 100;
  const progressPct =
    scopedBeats.length > 0
      ? Math.round(((sessionCompleted ? scopedBeats.length : stepIdx) / scopedBeats.length) * 100)
      : 0;

  return (
    <section
      className={`shrink-0 border-t border-white/10 bg-[#101622] px-4 py-2.5 select-none transition-colors ${
        hitFlash ? 'bg-emerald-950/40' : ''
      }`}
    >
      {/* Top Row: Title + Scope + Tolerance + Mic Toggle */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
            <Target className="h-3.5 w-3.5" />
            <span>{isZh ? '互动等待模式 (Wait Mode)' : 'Interactive Wait Mode'}</span>
          </div>

          {hasSelectionRange && selectionStartBar && selectionEndBar ? (
            <span className="rounded-full border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-300">
              {isZh
                ? `A-B 区间: 第 ${selectionStartBar}-${selectionEndBar} 小节`
                : `A-B Scope: Bars ${selectionStartBar}-${selectionEndBar}`}
            </span>
          ) : (
            <span className="rounded bg-white/5 px-2 py-0.5 text-[10px] text-zinc-400">
              {isZh ? `全曲 · ${scopedBeats.length} 拍` : `Full Track · ${scopedBeats.length} beats`}
            </span>
          )}

          {roundsCompleted > 0 && (
            <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
              {isZh ? `已完成 ${roundsCompleted} 轮` : `${roundsCompleted} rounds`}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Tolerance Selector */}
          <select
            aria-label={isZh ? '音准判定容差' : 'Pitch tolerance'}
            value={tolerance}
            onChange={(e) => setTolerance(e.target.value as WaitModeTolerance)}
            className="h-7 rounded-md border border-white/10 bg-[#181e2c] px-2 text-[11px] text-zinc-200 outline-none"
          >
            <option value="strict">{isZh ? '严格 (±25¢)' : 'Strict (±25¢)'}</option>
            <option value="normal">{isZh ? '标准 (±40¢)' : 'Normal (±40¢)'}</option>
            <option value="relaxed">{isZh ? '宽松 (±55¢)' : 'Relaxed (±55¢)'}</option>
          </select>

          {/* Auto-Preview Sound Toggle */}
          <button
            type="button"
            onClick={() => setAutoPreviewSound((v) => !v)}
            className={`h-7 rounded-md border px-2 text-[11px] transition ${
              autoPreviewSound
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                : 'border-white/10 bg-white/5 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {isZh ? '自动提示音' : 'Auto Hint'}
          </button>

          {/* Mic Start / Stop */}
          <button
            type="button"
            disabled={scopedBeats.length === 0}
            onClick={() => (isListening ? stopMicrophone() : void startMicrophone())}
            className={`flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11px] font-semibold transition disabled:opacity-40 ${
              isListening
                ? 'border border-rose-500/40 bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                : 'bg-emerald-500 text-zinc-950 hover:bg-emerald-400'
            }`}
          >
            {isListening ? (
              <>
                <MicOff className="h-3.5 w-3.5" />
                {isZh ? '停止拾音' : 'Stop Mic'}
              </>
            ) : (
              <>
                <Mic className="h-3.5 w-3.5" />
                {isZh ? '开启拾音等待' : 'Start Listening'}
              </>
            )}
          </button>

          <button
            type="button"
            onClick={resetSession}
            title={isZh ? '从头开始本轮练习' : 'Restart session'}
            className="rounded-md border border-white/10 bg-white/5 p-1 text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={toggleWaitModePanel}
            title={isZh ? '关闭等待模式' : 'Close Wait Mode'}
            className="rounded p-1 text-zinc-400 transition hover:bg-white/10 hover:text-zinc-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {micError && (
        <div className="mb-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
          {micError}
        </div>
      )}

      {/* Main Content: Completion Banner OR Active Target HUD */}
      {scopedBeats.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-[#0b0f18] px-4 py-3 text-center text-xs text-zinc-400">
          {isZh
            ? '当前音轨暂无可判定的弦乐音符（请切换至吉他或贝斯音轨）。'
            : 'No playable stringed notes on the active track (switch to a guitar or bass track).'}
        </div>
      ) : sessionCompleted ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3">
          <div className="flex items-center gap-3">
            <Trophy className="h-6 w-6 text-amber-400" />
            <div>
              <div className="text-sm font-bold text-emerald-200">
                {isZh ? '本轮等待模式练习完成！' : 'Wait Mode Session Complete!'}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-3 font-mono text-xs text-zinc-300">
                <span>
                  {isZh ? '命中' : 'Hits'}: <strong className="text-emerald-300">{hits}</strong> /{' '}
                  {scopedBeats.length}
                </span>
                <span>
                  {isZh ? '命中率' : 'Accuracy'}:{' '}
                  <strong className="text-amber-300">{accuracyPct}%</strong>
                </span>
                <span>
                  {isZh ? '最高连击' : 'Best Streak'}:{' '}
                  <strong className="text-orange-300">{bestStreak}</strong>
                </span>
                <span>
                  {isZh ? '用时' : 'Time'}: <strong>{elapsedSec}s</strong>
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={resetSession}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {isZh ? '再来一遍' : 'Practice Again'}
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#0b0f18] px-3.5 py-2.5">
            {/* Left: Target Beat & Notes */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-center">
                <div className="font-mono text-[10px] text-zinc-400">
                  Bar {currentTarget?.barNumber ?? 1}
                </div>
                <div className="font-mono text-xs font-bold text-amber-300">
                  {stepIdx + 1} / {scopedBeats.length}
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center gap-1.5 text-[11px] text-zinc-400">
                  <span>{isZh ? '请弹奏目标音：' : 'Play target:'}</span>
                  {currentTarget?.chordName && (
                    <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                      {currentTarget.chordName}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {currentTarget?.notes.map((n, i) => (
                    <span
                      key={`${n.stringNumber}-${n.fret}-${i}`}
                      className="rounded-md border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 font-mono text-xs font-semibold text-amber-200"
                    >
                      S{n.stringNumber}·F{n.fret} ({n.noteName})
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Center: Live Detected Pitch + Stats */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 font-mono text-xs">
                <span className="text-[10px] text-zinc-500">
                  {isZh ? '实时拾音' : 'Detected'}
                </span>
                <span
                  className={`font-bold ${
                    hitFlash
                      ? 'text-emerald-400'
                      : detectedLabel
                        ? 'text-sky-300'
                        : 'text-zinc-500'
                  }`}
                >
                  {hitFlash
                    ? isZh
                      ? '命中 ✓'
                      : 'Hit ✓'
                    : detectedLabel ?? (isListening ? '...' : '--')}
                </span>
                {detectedCents !== null && !hitFlash && (
                  <span className="text-[11px] text-zinc-400">
                    {detectedCents > 0 ? `+${detectedCents}¢` : `${detectedCents}¢`}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 font-mono text-xs">
                <span className="flex items-center gap-1 text-orange-300" title={isZh ? '当前连击' : 'Streak'}>
                  <Flame className="h-3.5 w-3.5 text-orange-400" />
                  {streak}
                </span>
                <span className="text-zinc-500">|</span>
                <span className="text-emerald-300">{accuracyPct}%</span>
              </div>
            </div>

            {/* Right: Target Preview & Manual Step Controls */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (currentTarget) {
                    onPlayTargetBeat(currentTarget.trackIndex, currentTarget.tick);
                  }
                }}
                title={isZh ? '试听当前目标音' : 'Hear target note'}
                className="flex h-7 items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 text-[11px] text-zinc-200 transition hover:bg-white/10"
              >
                <Volume2 className="h-3.5 w-3.5 text-amber-400" />
                <span className="hidden sm:inline">{isZh ? '听目标音' : 'Hear'}</span>
              </button>

              <button
                type="button"
                disabled={stepIdx === 0}
                onClick={stepBackward}
                title={isZh ? '上一拍' : 'Previous beat'}
                className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-white/5 text-zinc-300 transition hover:bg-white/10 disabled:opacity-35"
              >
                <SkipBack className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={() => advanceBeat(false)}
                title={isZh ? '跳过此拍' : 'Skip beat'}
                className="flex h-7 items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 text-[11px] text-zinc-400 transition hover:bg-white/10 hover:text-zinc-200"
              >
                <SkipForward className="h-3.5 w-3.5" />
                <span className="hidden md:inline">{isZh ? '跳过' : 'Skip'}</span>
              </button>

              <button
                type="button"
                onClick={() => advanceBeat(true)}
                title={isZh ? '确认弹对并进入下一拍 (Enter)' : 'Confirm hit & next beat (Enter)'}
                className="flex h-7 items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2.5 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/25"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>{isZh ? '下一拍' : 'Next'}</span>
              </button>
            </div>
          </div>

          {/* Sleek Session Progress Bar */}
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-amber-400 transition-all duration-200"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      )}
    </section>
  );
}
