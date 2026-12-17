import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Guitar, Sparkles, X } from 'lucide-react';
import { useI18n } from '@/i18n/useI18n';
import { useStudioStore } from '@/store/useStudioStore';
import {
  computeCapoRecommendations,
  type ChordDiagramShape,
} from '@/utils/capoOptimizer';
import { STANDARD_GUITAR_TUNING } from '@/utils/music';
import { midiToFrequency, playPluckedReferenceTone } from '@/utils/pitchDetector';

function MiniChordSvg({ shape }: { shape: ChordDiagramShape }) {
  const fretted = shape.frets.filter((f) => f > 0);
  const maxFret = fretted.length > 0 ? Math.max(...fretted) : 4;
  const baseFret = maxFret > 4 ? Math.min(...fretted) : 1;

  return (
    <svg viewBox="0 0 76 86" className="h-20 w-18 shrink-0">
      {/* Chord Name */}
      <text
        x="38"
        y="12"
        textAnchor="middle"
        fill="#f4f4f5"
        fontSize="11"
        fontWeight="700"
        fontFamily="ui-monospace, monospace"
      >
        {shape.name}
      </text>

      {/* Nut or Base Fret label */}
      {baseFret === 1 ? (
        <line x1="13" y1="24" x2="63" y2="24" stroke="#fbbf24" strokeWidth="2.5" />
      ) : (
        <text x="4" y="34" fill="#94a3b8" fontSize="8" fontFamily="ui-monospace, monospace">
          {baseFret}fr
        </text>
      )}

      {/* Horizontal fret wires (4 frets) */}
      {[0, 1, 2, 3, 4].map((row) => (
        <line
          key={row}
          x1="13"
          y1={24 + row * 13}
          x2="63"
          y2={24 + row * 13}
          stroke="rgba(148,163,184,0.35)"
          strokeWidth="1"
        />
      ))}

      {/* 6 vertical strings (low E left -> high E right) */}
      {[0, 1, 2, 3, 4, 5].map((s) => {
        const x = 13 + s * 10;
        const fret = shape.frets[s];
        return (
          <g key={s}>
            <line
              x1={x}
              y1="24"
              x2={x}
              y2="76"
              stroke="rgba(148,163,184,0.45)"
              strokeWidth={s < 3 ? 1.3 : 1}
            />
            {fret === -1 ? (
              <text
                x={x}
                y="21"
                textAnchor="middle"
                fill="#71717a"
                fontSize="8"
                fontWeight="700"
              >
                ×
              </text>
            ) : fret === 0 ? (
              <circle
                cx={x}
                cy="18.5"
                r="2.4"
                fill="none"
                stroke="#34d399"
                strokeWidth="1.2"
              />
            ) : (
              <circle
                cx={x}
                cy={24 + (fret - baseFret + 0.5) * 13}
                r="4"
                fill={shape.isOpenFriendly ? '#f59e0b' : '#f43f5e'}
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}

const SAMPLE_PROGRESSIONS = [
  { labelZh: '大横按地狱 (F# B C#m G#m)', labelEn: 'Barre Hell (F# B C#m G#m)', chords: 'F# B C#m G#m' },
  { labelZh: '降半音流行 (Eb Bb Cm Ab)', labelEn: 'Eb Pop (Eb Bb Cm Ab)', chords: 'Eb Bb Cm Ab' },
  { labelZh: 'B 大调抒情 (B F# G#m E)', labelEn: 'Key of B (B F# G#m E)', chords: 'B F# G#m E' },
];

export function CapoHelperModal() {
  const { locale } = useI18n();
  const isZh = locale === 'zh';

  const open = useStudioStore((s) => s.showCapoModal);
  const setOpen = useStudioStore((s) => s.setShowCapoModal);
  const practiceBeats = useStudioStore((s) => s.practiceBeats);
  const scoreTitle = useStudioStore((s) => s.scoreTitle);

  const scoreChords = useMemo(() => {
    const list: string[] = [];
    for (const beat of practiceBeats) {
      if (beat.chordName && !list.includes(beat.chordName)) {
        list.push(beat.chordName);
      }
    }
    return list;
  }, [practiceBeats]);

  const [chordInput, setChordInput] = useState('');
  const [selectedCapo, setSelectedCapo] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    if (scoreChords.length > 0) {
      setChordInput(scoreChords.join(' '));
    } else if (!chordInput) {
      setChordInput('Eb Bb Cm Ab');
    }
    setSelectedCapo(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, scoreChords.join(',')]);

  const recommendations = useMemo(() => {
    const tokens = chordInput
      .split(/[\s,|/]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return computeCapoRecommendations(tokens);
  }, [chordInput]);

  if (!open) return null;

  const activeRec =
    recommendations.find((r) => r.capo === selectedCapo) ?? recommendations[0] ?? null;

  const auditionChord = (shape?: ChordDiagramShape) => {
    if (!shape) return;
    // Strum low-to-high with 35ms arpeggio delay
    const reversedTuning = [...STANDARD_GUITAR_TUNING].reverse(); // Low E -> High E
    shape.frets.forEach((fret, idx) => {
      if (fret < 0) return;
      const midi = reversedTuning[idx] + fret;
      window.setTimeout(() => {
        playPluckedReferenceTone(midiToFrequency(midi));
      }, idx * 35);
    });
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#141925] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amber-400" />
              <h2 className="text-sm font-semibold text-zinc-100">
                {isZh ? '变调夹 (Capo) 免大横按智能助手' : 'Smart Capo Optimizer & Chord Diagrams'}
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              {isZh
                ? '自动分析曲谱和弦，推荐夹几品可以把满屏大横按变成轻松开放和弦'
                : 'Finds the optimal capo fret to replace hard barre chords with open shapes'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Chord Input + Quick Presets */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-zinc-300">
                {scoreChords.length > 0
                  ? isZh
                    ? `已自动提取「${scoreTitle}」和弦（也可手动修改）：`
                    : `Extracted chords from "${scoreTitle}" (editable):`
                  : isZh
                    ? '输入任意歌曲和弦进行（空格分隔）：'
                    : 'Enter any chord progression (space-separated):'}
              </span>
            </div>
            <input
              type="text"
              value={chordInput}
              onChange={(e) => {
                setChordInput(e.target.value);
                setSelectedCapo(null);
              }}
              placeholder="e.g. F# B C#m G#m"
              className="h-9 w-full rounded-lg border border-white/15 bg-[#0d1018] px-3 font-mono text-xs text-zinc-100 outline-none focus:border-amber-500/60"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {SAMPLE_PROGRESSIONS.map((item) => (
                <button
                  key={item.chords}
                  type="button"
                  onClick={() => {
                    setChordInput(item.chords);
                    setSelectedCapo(null);
                  }}
                  className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] text-zinc-300 transition hover:border-amber-500/40 hover:bg-amber-500/10 hover:text-amber-200"
                >
                  {isZh ? item.labelZh : item.labelEn}
                </button>
              ))}
            </div>
          </div>

          {/* Ranked Top Capo Recommendations */}
          {recommendations.length > 0 && (
            <>
              <div>
                <div className="mb-2 text-xs font-semibold text-zinc-300">
                  {isZh ? '推荐变调夹方案（点击切换对照表）：' : 'Top Capo Recommendations:'}
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {recommendations.slice(0, 4).map((rec, idx) => {
                    const isSelected = activeRec?.capo === rec.capo;
                    return (
                      <button
                        key={rec.capo}
                        type="button"
                        onClick={() => setSelectedCapo(rec.capo)}
                        className={`rounded-xl border p-3 text-left transition ${
                          isSelected
                            ? 'border-emerald-500/60 bg-emerald-500/15'
                            : 'border-white/10 bg-[#0d1018] hover:border-white/20 hover:bg-white/[0.05]'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-sm font-bold text-zinc-100">
                            {rec.capo === 0 ? (isZh ? '不夹 (0品)' : 'No Capo') : `Capo ${rec.capo}`}
                          </span>
                          {idx === 0 && (
                            <span className="rounded-full bg-emerald-500 px-1.5 py-0.5 text-[9px] font-bold text-zinc-950">
                              BEST
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[11px]">
                          <span className="text-emerald-300">
                            {isZh ? `开放 ${rec.openCount}` : `Open ${rec.openCount}`}
                          </span>
                          <span
                            className={rec.barreCount === 0 ? 'text-emerald-400' : 'text-amber-400'}
                          >
                            {isZh ? `横按 ${rec.barreCount}` : `Barre ${rec.barreCount}`}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Active Capo Chord Mapping & Interactive SVG Diagrams */}
              {activeRec && (
                <div className="rounded-xl border border-white/10 bg-[#0d1018] p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                      <Guitar className="h-4 w-4 text-amber-400" />
                      <span>
                        {activeRec.capo === 0
                          ? isZh
                            ? '原调按法（不夹变调夹）'
                            : 'Original Shapes (No Capo)'
                          : isZh
                            ? `变调夹夹第 ${activeRec.capo} 品 · 实际按法与指法图（点击和弦可扫弦试听）`
                            : `Capo Fret ${activeRec.capo} · Chord Shapes (Click diagram to strum)`}
                      </span>
                    </div>
                    {activeRec.barreCount === 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" />
                        {isZh ? '零大横按！' : 'Zero Barre Chords!'}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {activeRec.mappings.map((m) => (
                      <button
                        key={`${m.original}-${m.playedShape}`}
                        type="button"
                        onClick={() => auditionChord(m.diagram)}
                        className="flex flex-col items-center rounded-xl border border-white/10 bg-[#141925] p-2.5 transition hover:border-amber-500/45 hover:bg-amber-500/[0.06]"
                      >
                        <div className="mb-1 flex items-center gap-1.5 font-mono text-[11px]">
                          <span className="text-zinc-400">{m.original}</span>
                          <span className="text-zinc-600">→</span>
                          <span
                            className={`font-bold ${
                              m.isOpenFriendly ? 'text-emerald-300' : 'text-rose-300'
                            }`}
                          >
                            {m.playedShape}
                          </span>
                        </div>

                        {m.diagram ? (
                          <MiniChordSvg shape={m.diagram} />
                        ) : (
                          <div className="flex h-20 items-center justify-center font-mono text-lg font-bold text-zinc-300">
                            {m.playedShape}
                          </div>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
