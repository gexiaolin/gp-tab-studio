import { useMemo } from 'react';
import { Guitar, X } from 'lucide-react';
import { useStudioStore } from '@/store/useStudioStore';
import { STANDARD_GUITAR_TUNING, midiToNoteName } from '@/utils/music';

const TOTAL_FRETS = 22;
const SINGLE_DOT_FRETS = new Set([3, 5, 7, 9, 15, 17, 19, 21]);
const DOUBLE_DOT_FRETS = new Set([12]);

export function FretboardVisualizer() {
  const showFretboard = useStudioStore((s) => s.showFretboard);
  const toggleFretboard = useStudioStore((s) => s.toggleFretboard);
  const tracks = useStudioStore((s) => s.tracks);
  const fretboardTrackIndex = useStudioStore((s) => s.fretboardTrackIndex);
  const setFretboardTrackIndex = useStudioStore((s) => s.setFretboardTrackIndex);
  const activeNotes = useStudioStore((s) => s.activeNotes);

  const stringedTracks = useMemo(
    () => tracks.filter((t) => !t.isPercussion && t.stringCount > 0),
    [tracks]
  );

  const currentTrack = useMemo(() => {
    const found = stringedTracks.find((t) => t.index === fretboardTrackIndex);
    return found ?? stringedTracks[0] ?? null;
  }, [stringedTracks, fretboardTrackIndex]);

  const tuning = useMemo(() => {
    if (currentTrack && currentTrack.tuning.length > 0) {
      return currentTrack.tuning;
    }
    return STANDARD_GUITAR_TUNING;
  }, [currentTrack]);

  const capo = currentTrack?.capo ?? 0;

  // Map active notes for the focused track by `${stringNumber}-${fret}`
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

  if (!showFretboard) return null;

  const frets = Array.from({ length: TOTAL_FRETS + 1 }, (_, i) => i);

  return (
    <section className="shrink-0 border-t border-white/10 bg-[#111520] px-4 py-2.5 select-none">
      {/* Fretboard Top Meta Row */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-amber-400">
            <Guitar className="h-3.5 w-3.5" />
            <span>实时指板</span>
          </div>

          {stringedTracks.length > 1 ? (
            <select
              aria-label="选择指板跟随音轨"
              value={currentTrack?.index ?? 0}
              onChange={(e) => setFretboardTrackIndex(Number(e.target.value))}
              className="rounded-md border border-white/10 bg-[#191f2e] px-2 py-0.5 text-xs text-zinc-200 outline-none focus:border-amber-500/60"
            >
              {stringedTracks.map((t) => (
                <option key={t.index} value={t.index}>
                  {t.name} ({t.stringCount}弦)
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

          {activeNoteChips.length > 0 && (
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
          )}
        </div>

        <button
          type="button"
          onClick={toggleFretboard}
          title="收起指板"
          className="rounded p-1 text-zinc-400 transition hover:bg-white/10 hover:text-zinc-200"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Scrollable Fretboard Neck */}
      <div className="overflow-x-auto pb-1">
        <div className="min-w-[820px]">
          {/* Fret Numbers Header */}
          <div className="mb-1 grid grid-cols-[44px_repeat(22,minmax(32px,1fr))] text-center font-mono text-[10px] text-zinc-500">
            <span className="text-zinc-400">空弦</span>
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

            {/* Strings Rows (Top = 1st highest string, matching TAB notation) */}
            <div className="relative flex flex-col">
              {tuning.map((openMidi, idx) => {
                const stringNumber = idx + 1;
                const thicknessPx = 1 + (idx / Math.max(1, tuning.length - 1)) * 1.8;
                const openNoteName = midiToNoteName(openMidi);

                return (
                  <div
                    key={`${stringNumber}-${openMidi}`}
                    className="relative grid h-6 grid-cols-[44px_repeat(22,minmax(32px,1fr))] items-center"
                  >
                    {/* Continuous Guitar String Wire */}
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

                    {/* Nut / Open String Cell (Fret 0) */}
                    {(() => {
                      const active = activeNoteMap.get(`${stringNumber}-0`);
                      return (
                        <div className="relative z-10 flex h-full items-center justify-center border-r-[3px] border-amber-200/60 bg-[#151821]">
                          {active ? (
                            <span className="flex h-5 w-7 items-center justify-center rounded-full bg-amber-500 font-mono text-[11px] font-bold text-zinc-950 shadow-[0_0_12px_rgba(245,158,11,0.85)]">
                              {active.isDead ? 'X' : openNoteName}
                            </span>
                          ) : (
                            <span className="font-mono text-[11px] font-medium text-zinc-400">
                              {openNoteName}
                            </span>
                          )}
                        </div>
                      );
                    })()}

                    {/* Frets 1..22 */}
                    {frets.slice(1).map((fret) => {
                      const active = activeNoteMap.get(`${stringNumber}-${fret}`);
                      const isCapoFret = capo > 0 && fret === capo;
                      const noteMidi = active?.midiValue || openMidi + capo + fret;

                      return (
                        <div
                          key={fret}
                          className={`relative z-10 flex h-full items-center justify-center border-r border-zinc-400/25 ${
                            isCapoFret ? 'bg-sky-500/15' : ''
                          }`}
                        >
                          {active && (
                            <span
                              title={`${stringNumber}弦 ${fret}品 (${midiToNoteName(noteMidi, true)})`}
                              className="flex h-5 min-w-[22px] items-center justify-center rounded-full bg-gradient-to-br from-amber-400 to-orange-500 px-1 font-mono text-[11px] font-bold text-zinc-950 shadow-[0_0_12px_rgba(245,158,11,0.85)] transition-transform duration-75"
                            >
                              {active.isDead ? 'X' : fret}
                            </span>
                          )}
                        </div>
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
