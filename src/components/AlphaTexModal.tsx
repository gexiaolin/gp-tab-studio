import { useEffect, useState } from 'react';
import { Code2, Guitar, Play, Plus, Save, Sparkles, Undo2, X } from 'lucide-react';
import { ALPHATEX_STARTER_TEMPLATE } from '@/data/demoScores';
import { useI18n } from '@/i18n/useI18n';
import { useStudioStore } from '@/store/useStudioStore';
import { STANDARD_GUITAR_TUNING, midiToNoteName } from '@/utils/music';
import { midiToFrequency, playPluckedReferenceTone } from '@/utils/pitchDetector';

interface AlphaTexModalProps {
  onPreviewTex: (title: string, tex: string) => void;
  onSaveTexToLibrary: (title: string, tex: string) => Promise<void>;
}

const COMPOSER_FRETS = Array.from({ length: 16 }, (_, i) => i);
const DURATIONS = [
  { denom: 1, labelZh: '全', labelEn: '1' },
  { denom: 2, labelZh: '二', labelEn: '1/2' },
  { denom: 4, labelZh: '四', labelEn: '1/4' },
  { denom: 8, labelZh: '八', labelEn: '1/8' },
  { denom: 16, labelZh: '十六', labelEn: '1/16' },
];

const QUICK_CHORDS: { label: string; notes: string; rootMidi: number }[] = [
  { label: 'C', notes: '(3.5 2.4 0.3 1.2 0.1)', rootMidi: 48 },
  { label: 'G', notes: '(3.6 2.5 0.4 0.3 0.2 3.1)', rootMidi: 43 },
  { label: 'Am', notes: '(0.5 2.4 2.3 1.2 0.1)', rootMidi: 45 },
  { label: 'Em', notes: '(0.6 2.5 2.4 0.3 0.2 0.1)', rootMidi: 40 },
  { label: 'Dm', notes: '(0.4 2.3 3.2 1.1)', rootMidi: 50 },
  { label: 'D', notes: '(0.4 2.3 3.2 2.1)', rootMidi: 50 },
  { label: 'E', notes: '(0.6 2.5 2.4 1.3 0.2 0.1)', rootMidi: 40 },
  { label: 'A', notes: '(0.5 2.4 2.3 2.2 0.1)', rootMidi: 45 },
  { label: 'Fmaj7', notes: '(3.4 2.3 1.2 0.1)', rootMidi: 53 },
];

export function AlphaTexModal({ onPreviewTex, onSaveTexToLibrary }: AlphaTexModalProps) {
  const { locale, t } = useI18n();
  const isZh = locale === 'zh';
  const open = useStudioStore((s) => s.showAlphaTexModal);
  const setOpen = useStudioStore((s) => s.setShowAlphaTexModal);
  const activeTab = useStudioStore((s) => s.activeTab);

  const [title, setTitle] = useState('My Practice Riff');
  const [tex, setTex] = useState(ALPHATEX_STARTER_TEMPLATE);
  const [history, setHistory] = useState<string[]>([]);

  // Visual Click-to-Compose fretboard state
  const [durationDenom, setDurationDenom] = useState<number>(8);
  const [chordBuildMode, setChordBuildMode] = useState<boolean>(false);
  const [stagedChordNotes, setStagedChordNotes] = useState<Map<number, number>>(new Map());

  useEffect(() => {
    if (!open) return;
    if (activeTab.format === 'tex' && activeTab.tex) {
      setTitle(activeTab.title);
      setTex(activeTab.tex);
    } else {
      setTitle('My Practice Riff');
      setTex(ALPHATEX_STARTER_TEMPLATE);
    }
    setHistory([]);
    setStagedChordNotes(new Map());
  }, [open, activeTab]);

  if (!open) return null;

  const appendToken = (token: string) => {
    setHistory((h) => [...h.slice(-19), tex]);
    setTex((prev) => {
      const trimmed = prev.trimEnd();
      if (!trimmed) return token;
      const sep = trimmed.endsWith('|') || trimmed.endsWith('\n') ? '\n' : ' ';
      return `${trimmed}${sep}${token}`;
    });
  };

  const handleFretClick = (stringNumber: number, fret: number) => {
    const openMidi = STANDARD_GUITAR_TUNING[stringNumber - 1] ?? 40;
    playPluckedReferenceTone(midiToFrequency(openMidi + fret));

    if (chordBuildMode) {
      setStagedChordNotes((prev) => {
        const next = new Map(prev);
        if (next.get(stringNumber) === fret) {
          next.delete(stringNumber);
        } else {
          next.set(stringNumber, fret);
        }
        return next;
      });
    } else {
      appendToken(`${fret}.${stringNumber}.${durationDenom}`);
    }
  };

  const commitStagedChord = () => {
    if (stagedChordNotes.size === 0) return;
    const entries = Array.from(stagedChordNotes.entries()).sort((a, b) => b[0] - a[0]);
    const token =
      entries.length === 1
        ? `${entries[0][1]}.${entries[0][0]}.${durationDenom}`
        : `(${entries.map(([s, f]) => `${f}.${s}`).join(' ')}).${durationDenom}`;
    appendToken(token);
    setStagedChordNotes(new Map());
  };

  const handleUndo = () => {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setTex(prev);
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#141925] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Code2 className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              {isZh ? '可视化点指板编谱器 & AlphaTex 编辑器' : 'Visual Fretboard Composer & AlphaTex Editor'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Editor Body */}
        <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-5">
          {/* Title + Template + Undo */}
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t.scoreNamePlaceholder}
              className="h-9 min-w-[200px] flex-1 rounded-lg border border-white/10 bg-[#0d1018] px-3 text-xs font-medium text-zinc-100 outline-none focus:border-amber-500/60"
            />
            <button
              type="button"
              onClick={() => {
                setTitle('My Practice Riff');
                setTex(ALPHATEX_STARTER_TEMPLATE);
                setHistory([]);
              }}
              className="flex h-9 items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 text-xs text-zinc-300 transition hover:bg-white/10"
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              {t.loadTemplate}
            </button>
            <button
              type="button"
              disabled={history.length === 0}
              onClick={handleUndo}
              className="flex h-9 items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 text-xs text-zinc-300 transition hover:bg-white/10 disabled:opacity-40"
            >
              <Undo2 className="h-3.5 w-3.5" />
              {isZh ? '撤销' : 'Undo'}
            </button>
          </div>

          {/* Interactive Clickable Fretboard Composer */}
          <div className="rounded-xl border border-white/10 bg-[#0e121c] p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex items-center gap-1 font-semibold text-amber-400">
                  <Guitar className="h-3.5 w-3.5" />
                  {isZh ? '点指板发声写谱' : 'Click Fretboard to Compose'}
                </span>

                {/* Duration selector */}
                <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#151a27] p-0.5">
                  {DURATIONS.map((d) => (
                    <button
                      key={d.denom}
                      type="button"
                      onClick={() => setDurationDenom(d.denom)}
                      className={`rounded px-2 py-0.5 font-mono text-[11px] transition ${
                        durationDenom === d.denom
                          ? 'bg-amber-500 font-bold text-zinc-950'
                          : 'text-zinc-400 hover:text-zinc-100'
                      }`}
                    >
                      {isZh ? d.labelZh : d.labelEn}
                    </button>
                  ))}
                </div>

                {/* Single vs Chord builder toggle */}
                <button
                  type="button"
                  onClick={() => {
                    setChordBuildMode((v) => !v);
                    setStagedChordNotes(new Map());
                  }}
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                    chordBuildMode
                      ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                      : 'border-white/10 bg-white/5 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {chordBuildMode
                    ? isZh
                      ? '多弦和弦模式 (已开)'
                      : 'Chord Mode (On)'
                    : isZh
                      ? '单音点按模式'
                      : 'Single Note Mode'}
                </button>

                {chordBuildMode && stagedChordNotes.size > 0 && (
                  <button
                    type="button"
                    onClick={commitStagedChord}
                    className="flex items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-950 hover:bg-emerald-400"
                  >
                    <Plus className="h-3 w-3" />
                    {isZh ? `插入和弦 (${stagedChordNotes.size}音)` : `Insert Chord (${stagedChordNotes.size})`}
                  </button>
                )}
              </div>

              {/* Structural tokens */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => appendToken(`r.${durationDenom}`)}
                  className="rounded border border-white/10 bg-white/5 px-2 py-0.5 font-mono text-[11px] text-zinc-300 hover:bg-white/10"
                >
                  {isZh ? '休止 r' : 'Rest r'}
                </button>
                <button
                  type="button"
                  onClick={() => appendToken('|')}
                  className="rounded border border-white/10 bg-white/5 px-2 py-0.5 font-mono text-[11px] text-amber-300 hover:bg-white/10"
                >
                  {isZh ? '小节线 |' : 'Bar |'}
                </button>
              </div>
            </div>

            {/* 15-Fret Interactive Neck */}
            <div className="overflow-x-auto pb-1">
              <div className="min-w-[680px]">
                <div className="mb-0.5 grid grid-cols-[36px_repeat(15,minmax(32px,1fr))] text-center font-mono text-[10px] text-zinc-500">
                  <span>0</span>
                  {COMPOSER_FRETS.slice(1).map((f) => (
                    <span
                      key={f}
                      className={
                        [3, 5, 7, 9, 12, 15].includes(f) ? 'font-bold text-amber-400/80' : ''
                      }
                    >
                      {f}
                    </span>
                  ))}
                </div>

                <div className="overflow-hidden rounded-lg border border-white/10 bg-[#1f1a17]">
                  {STANDARD_GUITAR_TUNING.map((openMidi, sIdx) => {
                    const stringNumber = sIdx + 1;
                    return (
                      <div
                        key={stringNumber}
                        className="relative grid h-6 grid-cols-[36px_repeat(15,minmax(32px,1fr))] items-center"
                      >
                        <div
                          className="pointer-events-none absolute right-0 left-[36px] z-0 bg-zinc-400/45"
                          style={{ height: `${1 + sIdx * 0.3}px` }}
                        />
                        {COMPOSER_FRETS.map((fret) => {
                          const isStaged = stagedChordNotes.get(stringNumber) === fret;
                          const label = midiToNoteName(openMidi + fret);
                          return (
                            <button
                              key={fret}
                              type="button"
                              onClick={() => handleFretClick(stringNumber, fret)}
                              title={`S${stringNumber}·F${fret} (${label})`}
                              className={`relative z-10 flex h-full items-center justify-center border-r transition ${
                                fret === 0
                                  ? 'border-r-2 border-amber-200/50 bg-[#141822]'
                                  : 'border-zinc-500/25 hover:bg-amber-500/20'
                              }`}
                            >
                              {isStaged ? (
                                <span className="flex h-4.5 w-5 items-center justify-center rounded-full bg-sky-400 font-mono text-[10px] font-bold text-zinc-950">
                                  {fret}
                                </span>
                              ) : fret === 0 ? (
                                <span className="font-mono text-[10px] text-zinc-400">
                                  {label}
                                </span>
                              ) : (
                                <span className="font-mono text-[9px] text-transparent hover:text-amber-200">
                                  {fret}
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

            {/* Quick Open Chords Strip */}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-zinc-500">
                {isZh ? '快捷和弦:' : 'Quick Chords:'}
              </span>
              {QUICK_CHORDS.map((ch) => (
                <button
                  key={ch.label}
                  type="button"
                  onClick={() => {
                    playPluckedReferenceTone(midiToFrequency(ch.rootMidi));
                    appendToken(`${ch.notes}.${durationDenom}{ch "${ch.label}"}`);
                  }}
                  className="rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[11px] font-medium text-zinc-200 transition hover:border-amber-500/40 hover:bg-amber-500/15 hover:text-amber-200"
                >
                  {ch.label}
                </button>
              ))}
            </div>
          </div>

          {/* AlphaTex Source Textarea */}
          <textarea
            value={tex}
            onChange={(e) => setTex(e.target.value)}
            spellCheck={false}
            rows={9}
            className="w-full flex-1 resize-none rounded-xl border border-white/10 bg-[#0b0e15] p-3.5 font-mono text-xs leading-relaxed text-zinc-200 outline-none focus:border-sky-500/60"
          />
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-white/10 bg-[#10141f] px-5 py-3">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg border border-white/10 bg-white/5 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/10"
          >
            {t.cancel}
          </button>
          <button
            type="button"
            onClick={() => {
              onPreviewTex(title.trim() || 'Untitled AlphaTex', tex);
              setOpen(false);
            }}
            className="flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3.5 py-2 text-xs font-semibold text-sky-300 transition hover:bg-sky-500/25"
          >
            <Play className="h-3.5 w-3.5" />
            {t.previewNow}
          </button>
          <button
            type="button"
            onClick={async () => {
              await onSaveTexToLibrary(title.trim() || 'Untitled AlphaTex', tex);
              setOpen(false);
            }}
            className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-amber-400"
          >
            <Save className="h-3.5 w-3.5" />
            {t.saveAndOpen}
          </button>
        </div>
      </div>
    </div>
  );
}
