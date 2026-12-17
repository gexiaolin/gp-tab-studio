import { useEffect, useMemo, useRef, useState } from 'react';
import { Guitar, Sparkles, Volume2, X } from 'lucide-react';
import { useI18n } from '@/i18n/useI18n';
import { useStudioStore } from '@/store/useStudioStore';
import { STANDARD_GUITAR_TUNING, midiToNoteName } from '@/utils/music';
import {
  PITCH_CLASS_NAMES,
  SCALE_DEFINITIONS,
  detectKeyAndScale,
  getScalePitchClasses,
  type ScaleId,
} from '@/utils/musicTheory';
import { midiToFrequency, playPluckedReferenceTone } from '@/utils/pitchDetector';

const TOTAL_FRETS = 22;
const SINGLE_DOT_FRETS = new Set([3, 5, 7, 9, 15, 17, 19, 21]);
const DOUBLE_DOT_FRETS = new Set([12]);

export function FretboardVisualizer() {
  const { locale, t } = useI18n();
  const isZh = locale === 'zh';
  const showFretboard = useStudioStore((s) => s.showFretboard);
  const toggleFretboard = useStudioStore((s) => s.toggleFretboard);
  const tracks = useStudioStore((s) => s.tracks);
  const fretboardTrackIndex = useStudioStore((s) => s.fretboardTrackIndex);
  const setFretboardTrackIndex = useStudioStore((s) => s.setFretboardTrackIndex);
  const activeNotes = useStudioStore((s) => s.activeNotes);
  const scaleOverlay = useStudioStore((s) => s.scaleOverlay);
  const setScaleOverlay = useStudioStore((s) => s.setScaleOverlay);
  const practiceBeats = useStudioStore((s) => s.practiceBeats);

  const [pluckedCell, setPluckedCell] = useState<{
    key: string;
    label: string;
    stringNumber: number;
    fret: number;
  } | null>(null);
  const pluckTimerRef = useRef<number | null>(null);
  const [detectedBadge, setDetectedBadge] = useState<string | null>(null);

  useEffect(() => {
    setDetectedBadge(null);
  }, [fretboardTrackIndex, practiceBeats]);

  useEffect(() => {
    return () => {
      if (pluckTimerRef.current) {
        window.clearTimeout(pluckTimerRef.current);
      }
    };
  }, []);

  const stringedTracks = useMemo(
    () => tracks.filter((tr) => !tr.isPercussion && tr.stringCount > 0),
    [tracks]
  );

  const currentTrack = useMemo(() => {
    const found = stringedTracks.find((tr) => tr.index === fretboardTrackIndex);
    return found ?? stringedTracks[0] ?? null;
  }, [stringedTracks, fretboardTrackIndex]);

  const tuning = useMemo(() => {
    if (currentTrack && currentTrack.tuning.length > 0) {
      return currentTrack.tuning;
    }
    return STANDARD_GUITAR_TUNING;
  }, [currentTrack]);

  const capo = currentTrack?.capo ?? 0;

  const scalePitchClasses = useMemo(() => {
    if (!scaleOverlay.enabled) return null;
    return getScalePitchClasses(scaleOverlay.rootPitchClass, scaleOverlay.scaleId);
  }, [scaleOverlay.enabled, scaleOverlay.rootPitchClass, scaleOverlay.scaleId]);

  const activeNoteMap = useMemo(() => {
    const map = new Map<string, { fret: number; midiValue: number; isDead?: boolean }>();
    const targetTrackIdx = currentTrack?.index;
    for (const note of activeNotes) {
      if (targetTrackIdx !== undefined && note.trackIndex !== targetTrackIdx) continue;
      map.set(`${note.stringNumber}-${note.fret}`, {
        fret: note.fret,
        midiValue: note.midiValue,
        isDead: note.isDead,
      });
    }
    return map;
  }, [activeNotes, currentTrack]);

  const activeNoteChips = useMemo(() => {
    const chips: string[] = [];
    const targetTrackIdx = currentTrack?.index;
    for (const note of activeNotes) {
      if (targetTrackIdx !== undefined && note.trackIndex !== targetTrackIdx) continue;
      const openMidi = tuning[note.stringNumber - 1];
      const computedMidi = note.midiValue || (openMidi ? openMidi + capo + note.fret : 0);
      const label = computedMidi ? midiToNoteName(computedMidi, true) : '';
      chips.push(`S${note.stringNumber}·F${note.fret}${label ? ` (${label})` : ''}`);
    }
    return chips;
  }, [activeNotes, currentTrack, tuning, capo]);

  const handlePluckFret = (stringNumber: number, fret: number, midi: number) => {
    playPluckedReferenceTone(midiToFrequency(midi));
    const label = midiToNoteName(midi, true);
    setPluckedCell({
      key: `${stringNumber}-${fret}`,
      label,
      stringNumber,
      fret,
    });
    if (pluckTimerRef.current) {
      window.clearTimeout(pluckTimerRef.current);
    }
    pluckTimerRef.current = window.setTimeout(() => {
      setPluckedCell(null);
    }, 650);
  };

  const handleAutoDetectScale = () => {
    const allMidi: number[] = [];
    for (const beat of practiceBeats) {
      for (const n of beat.notes) {
        if (n.midiValue > 0) allMidi.push(n.midiValue);
      }
    }
    const detected = detectKeyAndScale(allMidi);
    if (detected) {
      setScaleOverlay({
        enabled: true,
        rootPitchClass: detected.rootPitchClass,
        scaleId: detected.scaleId,
      });
      const def = SCALE_DEFINITIONS.find((d) => d.id === detected.scaleId);
      const scaleName = def ? (isZh ? def.nameZh : def.nameEn) : detected.scaleId;
      setDetectedBadge(
        `${detected.rootName} ${scaleName} (${Math.round(detected.confidence * 100)}%)`
      );
    } else {
      setScaleOverlay({ enabled: true });
      setDetectedBadge(null);
    }
  };

  if (!showFretboard) return null;

  const frets = Array.from({ length: TOTAL_FRETS + 1 }, (_, i) => i);

  return (
    <section className="shrink-0 border-t border-white/10 bg-[#111520] px-4 py-2.5 select-none">
      {/* Fretboard Top Meta Row */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-amber-400">
            <Guitar className="h-3.5 w-3.5" />
            <span>{t.liveFretboard}</span>
          </div>

          {stringedTracks.length > 1 ? (
            <select
              aria-label={t.selectFretboardTrack}
              value={currentTrack?.index ?? 0}
              onChange={(e) => setFretboardTrackIndex(Number(e.target.value))}
              className="rounded-md border border-white/10 bg-[#191f2e] px-2 py-0.5 text-xs text-zinc-200 outline-none focus:border-amber-500/60"
            >
              {stringedTracks.map((tr) => (
                <option key={tr.index} value={tr.index}>
                  {tr.name} ({tr.stringCount}
                  {t.stringsUnit})
                </option>
              ))}
            </select>
          ) : (
            currentTrack && (
              <span className="rounded bg-white/5 px-2 py-0.5 text-[11px] text-zinc-400">
                {currentTrack.name} · {tuning.map((m) => midiToNoteName(m)).join(' ')}
                {capo > 0 ? ` · Capo ${capo}` : ''}
              </span>
            )
          )}

          {pluckedCell ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/45 bg-sky-500/15 px-2 py-0.5 font-mono text-[11px] font-medium text-sky-200">
              <Volume2 className="h-3 w-3 text-sky-400" />
              S{pluckedCell.stringNumber}·F{pluckedCell.fret} ({pluckedCell.label})
            </span>
          ) : activeNoteChips.length > 0 ? (
            <div className="hidden items-center gap-1.5 sm:flex">
              {activeNoteChips.slice(0, 6).map((chip, idx) => (
                <span
                  key={`${chip}-${idx}`}
                  className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-300"
                >
                  {chip}
                </span>
              ))}
            </div>
          ) : (
            <span className="hidden text-[10px] text-zinc-500 xl:inline">
              {isZh ? '点击任意品位可实时发声试听' : 'Click any fret to pluck & audition'}
            </span>
          )}
        </div>

        {/* Right: Scale Overlay Controls & Close */}
        <div className="flex flex-wrap items-center gap-1.5">
          {scaleOverlay.enabled && (
            <div className="hidden items-center gap-2 pr-1 text-[10px] text-zinc-400 lg:flex">
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-full border border-emerald-400 bg-emerald-500/40" />
                {isZh ? '根音' : 'Root'}
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-sky-400/50 ring-1 ring-sky-400/60" />
                {isZh ? '音阶内音' : 'Scale'}
              </span>
            </div>
          )}

          <button
            type="button"
            onClick={() => setScaleOverlay({ enabled: !scaleOverlay.enabled })}
            className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
              scaleOverlay.enabled
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                : 'border-white/10 bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
            }`}
          >
            {isZh ? '音阶叠层' : 'Scale Overlay'}
          </button>

          {scaleOverlay.enabled && (
            <>
              <select
                aria-label={isZh ? '音阶根音' : 'Scale Root'}
                value={scaleOverlay.rootPitchClass}
                onChange={(e) => {
                  setDetectedBadge(null);
                  setScaleOverlay({ rootPitchClass: Number(e.target.value) });
                }}
                className="rounded-md border border-white/10 bg-[#191f2e] px-1.5 py-0.5 font-mono text-[11px] text-emerald-300 outline-none focus:border-emerald-500/60"
              >
                {PITCH_CLASS_NAMES.map((name, pc) => (
                  <option key={name} value={pc}>
                    {name}
                  </option>
                ))}
              </select>

              <select
                aria-label={isZh ? '音阶类型' : 'Scale Type'}
                value={scaleOverlay.scaleId}
                onChange={(e) => {
                  setDetectedBadge(null);
                  setScaleOverlay({ scaleId: e.target.value as ScaleId });
                }}
                className="rounded-md border border-white/10 bg-[#191f2e] px-2 py-0.5 text-[11px] text-zinc-200 outline-none focus:border-emerald-500/60"
              >
                {SCALE_DEFINITIONS.map((def) => (
                  <option key={def.id} value={def.id}>
                    {isZh ? def.nameZh : def.nameEn}
                  </option>
                ))}
              </select>
            </>
          )}

          <button
            type="button"
            onClick={handleAutoDetectScale}
            title={
              isZh
                ? '根据当前曲谱音高分布自动识别调性与音阶把位'
                : 'Auto-detect key & scale from current track notes'
            }
            className="flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300 transition hover:bg-amber-500/20"
          >
            <Sparkles className="h-3 w-3" />
            <span>{detectedBadge ?? (isZh ? '自动识调' : 'Auto Key')}</span>
          </button>

          <button
            type="button"
            onClick={toggleFretboard}
            title={t.closeFretboard}
            className="rounded p-1 text-zinc-400 transition hover:bg-white/10 hover:text-zinc-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Scrollable Fretboard Neck */}
      <div className="overflow-x-auto pb-1">
        <div className="min-w-[820px]">
          {/* Fret Numbers Header */}
          <div className="mb-1 grid grid-cols-[44px_repeat(22,minmax(32px,1fr))] text-center font-mono text-[10px] text-zinc-500">
            <span className="text-zinc-400">{t.openString}</span>
            {frets.slice(1).map((fret) => (
              <span
                key={fret}
                className={
                  SINGLE_DOT_FRETS.has(fret) || DOUBLE_DOT_FRETS.has(fret)
                    ? 'font-semibold text-amber-400/80'
                    : ''
                }
              >
                {fret}
              </span>
            ))}
          </div>

          {/* Rosewood / Ebony Neck Container */}
          <div className="relative overflow-hidden rounded-lg border border-white/10 bg-gradient-to-b from-[#1e1916] via-[#261f1b] to-[#1b1613] shadow-inner">
            {/* Fretboard Pearl Inlay Dots */}
            <div className="pointer-events-none absolute inset-0 grid grid-cols-[44px_repeat(22,minmax(32px,1fr))]">
              <div />
              {frets.slice(1).map((fret) => (
                <div key={fret} className="relative flex items-center justify-center">
                  {SINGLE_DOT_FRETS.has(fret) && (
                    <span className="h-2.5 w-2.5 rounded-full bg-amber-100/20 ring-1 ring-amber-200/20" />
                  )}
                  {DOUBLE_DOT_FRETS.has(fret) && (
                    <div className="flex h-full flex-col items-center justify-around py-2">
                      <span className="h-2.5 w-2.5 rounded-full bg-amber-100/25 ring-1 ring-amber-200/25" />
                      <span className="h-2.5 w-2.5 rounded-full bg-amber-100/25 ring-1 ring-amber-200/25" />
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Strings Rows */}
            <div className="relative flex flex-col">
              {tuning.map((openMidi, idx) => {
                const stringNumber = idx + 1;
                const thicknessPx = 1 + (idx / Math.max(1, tuning.length - 1)) * 1.8;
                const openSoundMidi = openMidi + capo;
                const openNoteName = midiToNoteName(openSoundMidi);

                return (
                  <div
                    key={`${stringNumber}-${openMidi}`}
                    className="relative grid h-6 grid-cols-[44px_repeat(22,minmax(32px,1fr))] items-center"
                  >
                    <div
                      className="pointer-events-none absolute right-0 left-[44px] z-0"
                      style={{
                        height: `${thicknessPx}px`,
                        background:
                          idx >= tuning.length - 3
                            ? 'linear-gradient(90deg, #b89f7d, #d9c3a3, #9f8665)'
                            : 'linear-gradient(90deg, #9ca3af, #e5e7eb, #9ca3af)',
                        opacity: 0.72,
                      }}
                    />

                    {/* Nut / Open String Cell (Clickable to pluck!) */}
                    {(() => {
                      const cellKey = `${stringNumber}-0`;
                      const active = activeNoteMap.get(cellKey);
                      const isPlucked = pluckedCell?.key === cellKey;
                      const openPc = ((openSoundMidi % 12) + 12) % 12;
                      const inScale = scalePitchClasses?.has(openPc) ?? false;
                      const isRoot =
                        scaleOverlay.enabled && openPc === scaleOverlay.rootPitchClass;

                      return (
                        <button
                          type="button"
                          onClick={() => handlePluckFret(stringNumber, 0, openSoundMidi)}
                          title={`S${stringNumber} Open (${midiToNoteName(openSoundMidi, true)})`}
                          className="relative z-10 flex h-full cursor-pointer items-center justify-center border-r-[3px] border-amber-200/60 bg-[#151821] transition hover:bg-amber-500/15"
                        >
                          {active ? (
                            <span className="flex h-5 w-7 items-center justify-center rounded-full bg-amber-500 font-mono text-[11px] font-bold text-zinc-950 shadow-[0_0_12px_rgba(245,158,11,0.85)]">
                              {active.isDead ? 'X' : openNoteName}
                            </span>
                          ) : isPlucked ? (
                            <span className="flex h-5 w-7 items-center justify-center rounded-full bg-sky-400 font-mono text-[11px] font-bold text-zinc-950 shadow-[0_0_12px_rgba(56,189,248,0.85)]">
                              {openNoteName}
                            </span>
                          ) : isRoot ? (
                            <span className="flex h-4.5 w-6 items-center justify-center rounded-full border border-emerald-400/80 bg-emerald-500/20 font-mono text-[10px] font-bold text-emerald-300">
                              {openNoteName}
                            </span>
                          ) : inScale ? (
                            <span className="font-mono text-[11px] font-semibold text-sky-300">
                              {openNoteName}
                            </span>
                          ) : (
                            <span className="font-mono text-[11px] font-medium text-zinc-400">
                              {openNoteName}
                            </span>
                          )}
                        </button>
                      );
                    })()}

                    {/* Frets 1..22 (Clickable to pluck & audition!) */}
                    {frets.slice(1).map((fret) => {
                      const cellKey = `${stringNumber}-${fret}`;
                      const active = activeNoteMap.get(cellKey);
                      const isPlucked = pluckedCell?.key === cellKey;
                      const isCapoFret = capo > 0 && fret === capo;
                      const cellMidi = openMidi + capo + fret;
                      const noteMidi = active?.midiValue || cellMidi;
                      const cellPc = ((cellMidi % 12) + 12) % 12;
                      const inScale = scalePitchClasses?.has(cellPc) ?? false;
                      const isRoot =
                        scaleOverlay.enabled && cellPc === scaleOverlay.rootPitchClass;
                      const cellNoteLabel = midiToNoteName(cellMidi);

                      return (
                        <button
                          key={fret}
                          type="button"
                          onClick={() => handlePluckFret(stringNumber, fret, noteMidi)}
                          title={`S${stringNumber}·F${fret} (${midiToNoteName(noteMidi, true)})`}
                          className={`group/fret relative z-10 flex h-full cursor-pointer items-center justify-center border-r border-zinc-400/25 transition hover:bg-amber-400/15 ${
                            isCapoFret ? 'bg-sky-500/15' : ''
                          }`}
                        >
                          {active ? (
                            <span className="z-20 flex h-5 min-w-[22px] items-center justify-center rounded-full bg-gradient-to-br from-amber-400 to-orange-500 px-1 font-mono text-[11px] font-bold text-zinc-950 shadow-[0_0_12px_rgba(245,158,11,0.85)] transition-transform duration-75">
                              {active.isDead ? 'X' : fret}
                            </span>
                          ) : isPlucked ? (
                            <span className="z-20 flex h-5 min-w-[22px] items-center justify-center rounded-full bg-sky-400 px-1 font-mono text-[10px] font-bold text-zinc-950 shadow-[0_0_12px_rgba(56,189,248,0.85)]">
                              {cellNoteLabel}
                            </span>
                          ) : isRoot ? (
                            <span className="flex h-4 w-4 items-center justify-center rounded-full border border-emerald-400/80 bg-emerald-500/25 font-mono text-[9px] font-bold text-emerald-200">
                              {cellNoteLabel}
                            </span>
                          ) : inScale ? (
                            <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-sky-400/25 font-mono text-[8px] text-sky-200/90 ring-1 ring-sky-400/50">
                              {cellNoteLabel}
                            </span>
                          ) : (
                            <span className="font-mono text-[9px] font-medium text-transparent transition group-hover/fret:text-amber-200/85">
                              {cellNoteLabel}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
