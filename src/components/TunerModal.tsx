import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Mic, MicOff, Radio, Volume2, X } from 'lucide-react';
import { useI18n } from '@/i18n/useI18n';
import { useStudioStore } from '@/store/useStudioStore';
import { STANDARD_GUITAR_TUNING, midiToNoteName } from '@/utils/music';
import {
  TUNING_PRESETS,
  centsBetween,
  detectPitchYin,
  findClosestTargetString,
  frequencyToPitchInfo,
  midiToFrequency,
  playPluckedReferenceTone,
  warmupPitchWasm,
} from '@/utils/pitchDetector';

const A4_OPTIONS = [432, 440, 442, 444];
const IN_TUNE_CENTS = 5;

export function TunerModal() {
  const { locale, t } = useI18n();
  const open = useStudioStore((s) => s.showTunerModal);
  const setOpen = useStudioStore((s) => s.setShowTunerModal);
  const tracks = useStudioStore((s) => s.tracks);
  const fretboardTrackIndex = useStudioStore((s) => s.fretboardTrackIndex);

  const scoreTrack = useMemo(() => {
    const stringed = tracks.filter((tr) => !tr.isPercussion && tr.tuning.length > 0);
    return stringed.find((tr) => tr.index === fretboardTrackIndex) ?? stringed[0] ?? null;
  }, [tracks, fretboardTrackIndex]);

  const [selectedPresetId, setSelectedPresetId] = useState<string>('score');
  const [a4Hz, setA4Hz] = useState<number>(440);
  const [lockedStringIndex, setLockedStringIndex] = useState<number | null>(null);
  const [tunedStrings, setTunedStrings] = useState<Set<number>>(new Set());
  const [lastRefPlayed, setLastRefPlayed] = useState<string | null>(null);

  // Microphone & live pitch detection state
  const [isListening, setIsListening] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [detectedFreq, setDetectedFreq] = useState<number | null>(null);
  const [smoothedCents, setSmoothedCents] = useState<number>(0);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const recentFreqsRef = useRef<number[]>([]);
  const inTuneFramesRef = useRef<number>(0);

  // Active target tuning (high-to-low MIDI pitches)
  const activeTuning = useMemo(() => {
    if (selectedPresetId === 'score' && scoreTrack && scoreTrack.tuning.length > 0) {
      return scoreTrack.tuning;
    }
    const preset = TUNING_PRESETS.find((p) => p.id === selectedPresetId);
    return preset ? preset.tuning : STANDARD_GUITAR_TUNING;
  }, [selectedPresetId, scoreTrack]);

  // Reset tuned markers when tuning changes
  useEffect(() => {
    setLockedStringIndex(null);
    setTunedStrings(new Set());
  }, [activeTuning]);

  const stopMicrophone = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      void audioCtxRef.current.close();
      audioCtxRef.current = null;
    }
    recentFreqsRef.current = [];
    inTuneFramesRef.current = 0;
    setIsListening(false);
    setDetectedFreq(null);
    setSmoothedCents(0);
  }, []);

  // Always stop microphone when modal closes or unmounts; warm up Rust WASM FFT-YIN when opened
  useEffect(() => {
    if (open) {
      void warmupPitchWasm();
      return;
    }
    stopMicrophone();
    setMicError(null);
    setLastRefPlayed(null);
    return () => {
      stopMicrophone();
    };
  }, [open, stopMicrophone]);

  const startMicrophone = useCallback(async () => {
    setMicError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setMicError(t.tunerMicDenied);
      return;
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

      const tick = () => {
        analyser.getFloatTimeDomainData(timeBuffer);
        const result = detectPitchYin(timeBuffer, ctx.sampleRate);

        if (result && result.clarity > 0.72) {
          const hist = recentFreqsRef.current;
          hist.push(result.frequency);
          if (hist.length > 5) hist.shift();

          // Median smoothing to eliminate transient needle jitter
          const sorted = [...hist].sort((a, b) => a - b);
          const medianFreq = sorted[Math.floor(sorted.length / 2)];
          setDetectedFreq(medianFreq);
        } else if (recentFreqsRef.current.length > 0) {
          recentFreqsRef.current.shift();
          if (recentFreqsRef.current.length === 0) {
            setDetectedFreq(null);
          }
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    } catch {
      setMicError(t.tunerMicDenied);
      stopMicrophone();
    }
  }, [stopMicrophone, t.tunerMicDenied]);

  // Compute live pitch analysis against active tuning / locked string
  const liveAnalysis = useMemo(() => {
    if (!detectedFreq) return null;
    const chromatic = frequencyToPitchInfo(detectedFreq, a4Hz);

    if (lockedStringIndex !== null && activeTuning[lockedStringIndex] !== undefined) {
      const targetMidi = activeTuning[lockedStringIndex];
      const targetFreq = midiToFrequency(targetMidi, a4Hz);
      const cents = centsBetween(detectedFreq, targetFreq);
      return {
        ...chromatic,
        matchedStringIndex: lockedStringIndex,
        matchedStringNumber: lockedStringIndex + 1,
        targetMidi,
        targetFreq,
        centsForGauge: Math.max(-50, Math.min(50, cents)),
        rawCents: cents,
      };
    }

    const closest = findClosestTargetString(detectedFreq, activeTuning, a4Hz);
    if (closest && Math.abs(closest.cents) <= 180) {
      return {
        ...chromatic,
        matchedStringIndex: closest.index,
        matchedStringNumber: closest.stringNumber,
        targetMidi: closest.targetMidi,
        targetFreq: closest.targetFrequency,
        centsForGauge: Math.max(-50, Math.min(50, closest.cents)),
        rawCents: closest.cents,
      };
    }

    return {
      ...chromatic,
      matchedStringIndex: null,
      matchedStringNumber: null,
      targetMidi: chromatic.midi,
      targetFreq: chromatic.targetFrequency,
      centsForGauge: Math.max(-50, Math.min(50, chromatic.cents)),
      rawCents: chromatic.cents,
    };
  }, [detectedFreq, a4Hz, lockedStringIndex, activeTuning]);

  // Smooth needle & mark string as tuned when held within ±5¢
  useEffect(() => {
    if (!liveAnalysis) {
      inTuneFramesRef.current = 0;
      setSmoothedCents((prev) => prev * 0.75);
      return;
    }

    setSmoothedCents((prev) => prev * 0.45 + liveAnalysis.centsForGauge * 0.55);

    if (
      liveAnalysis.matchedStringIndex !== null &&
      Math.abs(liveAnalysis.rawCents) <= IN_TUNE_CENTS
    ) {
      inTuneFramesRef.current += 1;
      if (inTuneFramesRef.current >= 14) {
        const idx = liveAnalysis.matchedStringIndex;
        setTunedStrings((prev) => {
          if (prev.has(idx)) return prev;
          const next = new Set(prev);
          next.add(idx);
          return next;
        });
      }
    } else {
      inTuneFramesRef.current = 0;
    }
  }, [liveAnalysis]);

  if (!open) return null;

  const isInTune = liveAnalysis !== null && Math.abs(liveAnalysis.rawCents) <= IN_TUNE_CENTS;
  const isFlat = liveAnalysis !== null && liveAnalysis.rawCents < -IN_TUNE_CENTS;
  const isSharp = liveAnalysis !== null && liveAnalysis.rawCents > IN_TUNE_CENTS;

  // Needle angle: -50 cents => -62 deg, 0 cents => 0 deg, +50 cents => +62 deg
  const needleAngle = (Math.max(-50, Math.min(50, smoothedCents)) / 50) * 62;

  // Display strings from lowest (thickest, e.g. 6th string E2) to highest (1st string E4)
  const displayStrings = activeTuning
    .map((midi, idx) => ({
      index: idx,
      stringNumber: idx + 1,
      midi,
      label: midiToNoteName(midi, true),
      freq: midiToFrequency(midi, a4Hz),
    }))
    .reverse();

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#141925] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-emerald-400" />
              <h2 className="text-sm font-semibold text-zinc-100">{t.tunerTitle}</h2>
            </div>
            <p className="mt-0.5 text-[11px] text-zinc-400">{t.tunerSubtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto p-5">
          {/* Controls Row: Tuning Preset + A4 Calibration + Mic Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label={t.tunerPresetLabel}
                value={selectedPresetId}
                onChange={(e) => setSelectedPresetId(e.target.value)}
                className="h-9 rounded-lg border border-white/10 bg-[#0d1018] px-2.5 text-xs text-zinc-200 outline-none focus:border-amber-500/60"
              >
                {scoreTrack && (
                  <option value="score">
                    ★ {t.tunerFollowScore}: {scoreTrack.name} (
                    {scoreTrack.tuning.map((m) => midiToNoteName(m)).join(' ')})
                  </option>
                )}
                {TUNING_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {locale === 'zh' ? p.nameZh : p.nameEn}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#0d1018] px-2 py-1 text-xs">
                <span className="text-[11px] text-zinc-400">{t.tunerCalibration}</span>
                <select
                  aria-label={t.tunerCalibration}
                  value={a4Hz}
                  onChange={(e) => setA4Hz(Number(e.target.value))}
                  className="bg-transparent font-mono text-xs font-semibold text-amber-400 outline-none"
                >
                  {A4_OPTIONS.map((hz) => (
                    <option key={hz} value={hz} className="bg-[#141925]">
                      {hz} Hz
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <button
              type="button"
              onClick={() => (isListening ? stopMicrophone() : void startMicrophone())}
              className={`flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition ${
                isListening
                  ? 'border border-rose-500/40 bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                  : 'bg-emerald-500 text-zinc-950 shadow-sm shadow-emerald-500/25 hover:bg-emerald-400'
              }`}
            >
              {isListening ? (
                <>
                  <MicOff className="h-3.5 w-3.5" />
                  {t.tunerStopMic}
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5" />
                  {t.tunerStartMic}
                </>
              )}
            </button>
          </div>

          {micError && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-200">
              {micError}
            </div>
          )}

          {/* Precision SVG Tuner Gauge */}
          <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-b from-[#0e121b] to-[#0a0d14] px-4 pt-4 pb-5 text-center">
            <svg viewBox="0 0 320 155" className="mx-auto w-full max-w-[340px]">
              {/* Outer dim arc */}
              <path
                d="M 38 140 A 122 122 0 0 1 282 140"
                fill="none"
                stroke="rgba(148,163,184,0.18)"
                strokeWidth="8"
                strokeLinecap="round"
              />
              {/* Green sweet-spot arc (±5 cents around top center) */}
              <path
                d="M 148 19 A 122 122 0 0 1 172 19"
                fill="none"
                stroke={isInTune ? '#10b981' : 'rgba(16,185,129,0.45)'}
                strokeWidth="10"
                strokeLinecap="round"
              />

              {/* Scale ticks from -50 to +50 cents */}
              {[-50, -40, -30, -20, -10, 0, 10, 20, 30, 40, 50].map((c) => {
                const rad = (((c / 50) * 62 - 90) * Math.PI) / 180;
                const innerR = c === 0 ? 102 : c % 20 === 0 ? 106 : 112;
                const outerR = 122;
                const x1 = 160 + innerR * Math.cos(rad);
                const y1 = 140 + innerR * Math.sin(rad);
                const x2 = 160 + outerR * Math.cos(rad);
                const y2 = 140 + outerR * Math.sin(rad);
                return (
                  <line
                    key={c}
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke={c === 0 ? '#10b981' : 'rgba(148,163,184,0.45)'}
                    strokeWidth={c === 0 ? 2.5 : 1.5}
                    strokeLinecap="round"
                  />
                );
              })}

              {/* Flat / Sharp labels */}
              <text x="26" y="138" fill="#94a3b8" fontSize="13" fontWeight="700">
                ♭
              </text>
              <text x="286" y="138" fill="#94a3b8" fontSize="13" fontWeight="700">
                ♯
              </text>

              {/* Rotating Needle */}
              <g
                transform={`rotate(${needleAngle} 160 140)`}
                style={{ transition: 'transform 75ms ease-out' }}
              >
                <line
                  x1="160"
                  y1="140"
                  x2="160"
                  y2="32"
                  stroke={
                    !liveAnalysis
                      ? 'rgba(148,163,184,0.35)'
                      : isInTune
                        ? '#10b981'
                        : '#f59e0b'
                  }
                  strokeWidth="3.2"
                  strokeLinecap="round"
                />
                <circle
                  cx="160"
                  cy="140"
                  r="7"
                  fill={isInTune ? '#10b981' : liveAnalysis ? '#f59e0b' : '#475569'}
                />
              </g>
            </svg>

            {/* Center Note & Frequency Readout */}
            <div className="-mt-3 flex flex-col items-center">
              <div className="flex items-baseline gap-1.5">
                <span
                  className={`font-mono text-4xl font-bold tracking-tight ${
                    isInTune
                      ? 'text-emerald-400'
                      : liveAnalysis
                        ? 'text-amber-300'
                        : 'text-zinc-600'
                  }`}
                >
                  {liveAnalysis
                    ? `${liveAnalysis.noteName}${liveAnalysis.octave}`
                    : '--'}
                </span>
                {liveAnalysis && (
                  <span className="font-mono text-sm text-zinc-400">
                    {liveAnalysis.rawCents > 0
                      ? `+${liveAnalysis.rawCents}¢`
                      : `${liveAnalysis.rawCents}¢`}
                  </span>
                )}
              </div>

              <div className="mt-1 flex items-center gap-2 font-mono text-xs text-zinc-400">
                <span>
                  {detectedFreq ? `${detectedFreq.toFixed(1)} Hz` : '0.0 Hz'}
                </span>
                {liveAnalysis?.matchedStringNumber && (
                  <>
                    <span className="text-zinc-600">•</span>
                    <span className="text-sky-300">
                      S{liveAnalysis.matchedStringNumber} →{' '}
                      {midiToNoteName(liveAnalysis.targetMidi, true)} (
                      {liveAnalysis.targetFreq.toFixed(1)} Hz)
                    </span>
                  </>
                )}
              </div>

              {/* Guidance Badge */}
              <div className="mt-2.5 h-6">
                {isInTune ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-0.5 text-xs font-semibold text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {t.tunerInTune}
                  </span>
                ) : isFlat ? (
                  <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-0.5 text-xs font-medium text-amber-300">
                    {t.tunerTooLow}
                  </span>
                ) : isSharp ? (
                  <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-0.5 text-xs font-medium text-amber-300">
                    {t.tunerTooHigh}
                  </span>
                ) : (
                  <span className="text-xs text-zinc-500">
                    {isListening ? t.tunerListening : t.tunerIdle}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Target Strings Row (Click for Reference Pitch & Optional Lock) */}
          <div>
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-medium text-zinc-300">{t.tunerTargetStrings}</span>
              <div className="flex items-center gap-2">
                {lastRefPlayed && (
                  <span className="text-[11px] text-amber-300">
                    {t.tunerRefToneTip}: {lastRefPlayed}
                  </span>
                )}
                {lockedStringIndex !== null && (
                  <button
                    type="button"
                    onClick={() => setLockedStringIndex(null)}
                    className="rounded-md border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[11px] text-sky-300 hover:bg-sky-500/25"
                  >
                    {t.tunerAutoMatch}
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {displayStrings.map((str) => {
                const isMatched = liveAnalysis?.matchedStringIndex === str.index;
                const isLocked = lockedStringIndex === str.index;
                const isDone = tunedStrings.has(str.index);

                return (
                  <button
                    key={`${str.index}-${str.midi}`}
                    type="button"
                    onClick={() => {
                      playPluckedReferenceTone(str.freq);
                      setLastRefPlayed(`${str.stringNumber}${t.stringsUnit} ${str.label}`);
                      setLockedStringIndex((cur) => (cur === str.index ? null : str.index));
                    }}
                    className={`relative flex flex-col items-center rounded-xl border px-2 py-2.5 transition ${
                      isLocked
                        ? 'border-sky-400 bg-sky-500/20 text-sky-100 shadow-sm shadow-sky-500/20'
                        : isMatched && isInTune
                          ? 'border-emerald-400 bg-emerald-500/20 text-emerald-100'
                          : isMatched
                            ? 'border-amber-400 bg-amber-500/15 text-amber-100'
                            : isDone
                              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                              : 'border-white/10 bg-[#0d1018] text-zinc-200 hover:border-amber-500/40 hover:bg-white/[0.06]'
                    }`}
                  >
                    {isDone && (
                      <CheckCircle2 className="absolute top-1.5 right-1.5 h-3 w-3 text-emerald-400" />
                    )}
                    <span className="text-[10px] text-zinc-400">
                      S{str.stringNumber}
                    </span>
                    <span className="mt-0.5 font-mono text-base font-bold">{str.label}</span>
                    <span className="mt-0.5 flex items-center gap-0.5 font-mono text-[10px] text-zinc-500">
                      <Volume2 className="h-2.5 w-2.5" />
                      {Math.round(str.freq)}Hz
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
