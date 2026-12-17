import { useEffect, useRef, useState } from 'react';
import {
  AudioWaveform,
  Headphones,
  Loader2,
  Music2,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useI18n } from '@/i18n/useI18n';
import { useStudioStore } from '@/store/useStudioStore';
import type { BackingStyleId } from '@/types/tab';
import { formatTimeMs } from '@/utils/music';

interface BackingTrackPanelProps {
  onImportAudioFile: (file: File) => Promise<void>;
  onGenerateDemoTrack: (style?: BackingStyleId) => Promise<void>;
  onRemoveBackingTrack: () => Promise<void>;
  onUpdateBackingParams: (
    patch: Partial<{
      offsetMs: number;
      syncRatio: number;
      pitchSemitones: number;
      volume: number;
      enabled: boolean;
    }>
  ) => void;
  onToggleBackingOnlyAudio: () => void;
  onSeekScoreTime: (timeMs: number) => void;
}

const SMART_STYLES: { id: BackingStyleId; labelZh: string; labelEn: string }[] = [
  { id: 'auto', labelZh: '智能匹配', labelEn: 'Auto' },
  { id: 'ballad-cajon', labelZh: '抒情箱鼓', labelEn: 'Ballad Cajon' },
  { id: 'folk-rimshot', labelZh: '民谣轻鼓', labelEn: 'Folk Rimshot' },
  { id: 'pop-rock', labelZh: '流行摇滚', labelEn: 'Pop Rock' },
  { id: 'ambient-strings', labelZh: '纯贝斯弦乐', labelEn: 'Strings & Bass' },
];

export function BackingTrackPanel({
  onImportAudioFile,
  onGenerateDemoTrack,
  onRemoveBackingTrack,
  onUpdateBackingParams,
  onToggleBackingOnlyAudio,
  onSeekScoreTime,
}: BackingTrackPanelProps) {
  const { locale, t } = useI18n();
  const isZh = locale === 'zh';
  const inputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [selectedStyle, setSelectedStyle] = useState<BackingStyleId>('auto');
  const [hoverInfo, setHoverInfo] = useState<{ ratio: number; audioMs: number } | null>(null);
  const isScrubbingWaveRef = useRef(false);

  const showBackingPanel = useStudioStore((s) => s.showBackingPanel);
  const toggleBackingPanel = useStudioStore((s) => s.toggleBackingPanel);
  const backing = useStudioStore((s) => s.backingTrack);
  const currentTimeMs = useStudioStore((s) => s.currentTimeMs);
  const playbackSpeed = useStudioStore((s) => s.playbackSpeed);
  const masterVolume = useStudioStore((s) => s.masterVolume);

  const isWsolaActive =
    Math.abs(playbackSpeed * backing.syncRatio - 1.0) >= 0.003 || backing.pitchSemitones !== 0;

  const audioPosMs = currentTimeMs * backing.syncRatio + backing.offsetMs;
  const playheadProgress =
    backing.durationMs > 0 ? Math.max(0, Math.min(1, audioPosMs / backing.durationMs)) : 0;

  // Render Static Studio Waveform Canvas ONLY when waveform data, enabled state, offset, or size changes.
  // Live playhead moves via pure GPU CSS overlay -> ZERO 60fps canvas redraws & ZERO ResizeObserver churn!
  useEffect(() => {
    if (!showBackingPanel || !backing.loaded || backing.peaks.length === 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const drawWaveform = () => {
      const dpr = window.devicePixelRatio || 1;
      const width = canvas.clientWidth || 640;
      const height = canvas.clientHeight || 44;
      if (
        canvas.width !== Math.floor(width * dpr) ||
        canvas.height !== Math.floor(height * dpr)
      ) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const peaks = backing.peaks;
      const offsetStartNorm =
        backing.durationMs > 0
          ? Math.max(0, Math.min(1, backing.offsetMs / backing.durationMs))
          : 0;

      // Shade pre-offset lead-in area if offsetMs > 0
      if (offsetStartNorm > 0) {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.08)';
        ctx.fillRect(0, 0, offsetStartNorm * width, height);
      }

      const barGap = width / peaks.length;
      const barWidth = Math.max(1.2, barGap * 0.68);
      const midY = height / 2;

      ctx.fillStyle = backing.enabled ? 'rgba(56, 189, 248, 0.55)' : 'rgba(100, 116, 139, 0.35)';
      for (let i = 0; i < peaks.length; i += 1) {
        const amp = Math.max(0.08, peaks[i]);
        const barH = amp * (height - 8);
        const x = i * barGap;
        const y = midY - barH / 2;
        ctx.fillRect(x, y, barWidth, barH);
      }

      // Offset marker line (Bar 1 alignment point)
      if (offsetStartNorm > 0 && offsetStartNorm < 1) {
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(offsetStartNorm * width, 0);
        ctx.lineTo(offsetStartNorm * width, height);
        ctx.stroke();
      }

      ctx.restore();
    };

    drawWaveform();
    const ro = new ResizeObserver(drawWaveform);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [
    showBackingPanel,
    backing.loaded,
    backing.peaks,
    backing.durationMs,
    backing.offsetMs,
    backing.enabled,
  ]);

  if (!showBackingPanel) return null;

  const isBackingOnly = masterVolume <= 0.02;

  const seekFromClientX = (clientX: number, rect: DOMRect) => {
    if (backing.durationMs <= 0 || rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const clickedAudioMs = ratio * backing.durationMs;
    setHoverInfo({ ratio, audioMs: clickedAudioMs });
    const targetScoreMs = Math.max(
      0,
      (clickedAudioMs - backing.offsetMs) / Math.max(0.1, backing.syncRatio)
    );
    onSeekScoreTime(targetScoreMs);
  };

  return (
    <section
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file) void onImportAudioFile(file);
      }}
      className={`shrink-0 border-t border-white/10 bg-[#101521] px-4 py-2.5 select-none transition ${
        isDragOver ? 'ring-2 ring-inset ring-sky-400/70' : ''
      }`}
    >
      <input
        ref={inputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac,.aac"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void onImportAudioFile(file);
            e.target.value = '';
          }
        }}
      />

      {/* Top Row */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-400">
            <AudioWaveform className="h-3.5 w-3.5" />
            <span>{t.backingPanelTitle}</span>
          </div>

          {backing.loaded && (
            <>
              <span className="max-w-[200px] truncate rounded bg-white/5 px-2 py-0.5 text-[11px] text-zinc-200">
                {backing.fileName}
              </span>
              <span className="hidden font-mono text-[11px] text-zinc-500 sm:inline">
                {formatTimeMs(backing.durationMs)}
              </span>
              <span
                className={`hidden rounded-full border px-2 py-0.5 text-[10px] font-medium md:inline-flex ${
                  isWsolaActive
                    ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                    : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                }`}
              >
                {isWsolaActive ? t.backingBadgeWsola : t.backingBadgePassthrough}
              </span>
              {backing.dspEngine === 'rust-wasm' && (
                <span
                  title="Rust WebAssembly SIMD128 AudioWorklet + PLL Soft-Sync"
                  className="hidden items-center gap-1 rounded-full border border-orange-500/40 bg-orange-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-orange-300 sm:inline-flex"
                >
                  ⚡ Rust WASM
                </span>
              )}
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {backing.loaded && (
            <>
              {/* Quick Style Re-generation Pills for Smart Accompaniment */}
              <div className="hidden items-center gap-1 rounded-md border border-white/10 bg-[#0b0f18] p-0.5 md:flex">
                {SMART_STYLES.filter((s) => s.id !== 'auto').map((style) => {
                  const active = backing.generatedStyle === style.id;
                  return (
                    <button
                      key={style.id}
                      type="button"
                      onClick={() => {
                        setSelectedStyle(style.id);
                        void onGenerateDemoTrack(style.id);
                      }}
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                        active
                          ? 'bg-amber-500/25 text-amber-200'
                          : 'text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
                      }`}
                    >
                      {isZh ? style.labelZh : style.labelEn}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={onToggleBackingOnlyAudio}
                className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                  isBackingOnly
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                    : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
                }`}
              >
                <Headphones className="h-3 w-3" />
                <span>{isBackingOnly ? t.backingOnlyAudio : t.backingBlendMode}</span>
              </button>

              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                title={t.backingReplace}
                className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-zinc-300 transition hover:bg-white/10"
              >
                {t.backingReplace}
              </button>

              <button
                type="button"
                onClick={() => void onRemoveBackingTrack()}
                title={t.backingRemove}
                className="rounded-md border border-white/10 bg-white/5 p-1 text-zinc-400 transition hover:bg-rose-500/15 hover:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={toggleBackingPanel}
            title={t.backingClose}
            className="rounded p-1 text-zinc-400 transition hover:bg-white/10 hover:text-zinc-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Body: Decoding / Empty / Loaded Waveform & Controls */}
      {backing.isDecoding ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#0b0f18] py-4 text-xs text-zinc-300">
          <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
          <span>{t.backingDecoding}</span>
        </div>
      ) : !backing.loaded ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-white/15 bg-white/[0.02] px-4 py-3">
          <div className="flex items-center gap-2.5 text-xs text-zinc-400">
            <Music2 className="h-4 w-4 shrink-0 text-sky-400" />
            <span>{t.backingDropHint}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {/* Smart Accompaniment Style Selector */}
            <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-[#0b0f18] p-0.5">
              {SMART_STYLES.map((style) => (
                <button
                  key={style.id}
                  type="button"
                  onClick={() => setSelectedStyle(style.id)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                    selectedStyle === style.id
                      ? 'bg-amber-500/25 text-amber-200'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {isZh ? style.labelZh : style.labelEn}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void onGenerateDemoTrack(selectedStyle)}
              className="flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25"
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              {t.backingGenerateDemo}
            </button>

            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-sky-400"
            >
              <Upload className="h-3.5 w-3.5" />
              {t.backingImportAudio}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {/* Interactive Waveform Canvas (Static Bars + Pointer Drag Scrub + Hover Time + GPU Playhead) */}
          <div className="relative overflow-hidden rounded-lg border border-white/10 bg-[#0b0f18] px-2 py-1">
            <div className="relative h-11 w-full">
              <canvas
                ref={canvasRef}
                onPointerDown={(e) => {
                  if (backing.durationMs <= 0) return;
                  isScrubbingWaveRef.current = true;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  seekFromClientX(e.clientX, e.currentTarget.getBoundingClientRect());
                }}
                onPointerMove={(e) => {
                  if (backing.durationMs <= 0) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  setHoverInfo({ ratio, audioMs: ratio * backing.durationMs });
                  if (isScrubbingWaveRef.current) {
                    seekFromClientX(e.clientX, rect);
                  }
                }}
                onPointerUp={(e) => {
                  if (isScrubbingWaveRef.current) {
                    isScrubbingWaveRef.current = false;
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                  }
                }}
                onPointerCancel={() => {
                  isScrubbingWaveRef.current = false;
                }}
                onPointerLeave={() => {
                  if (!isScrubbingWaveRef.current) setHoverInfo(null);
                }}
                className="h-11 w-full cursor-pointer touch-none"
              />
              {/* Subtle played-region tint */}
              <div
                className="pointer-events-none absolute inset-y-0 left-0 bg-sky-400/10"
                style={{ width: `${playheadProgress * 100}%` }}
              />
              {/* Hover guide line & timestamp badge */}
              {hoverInfo && (
                <>
                  <div
                    className="pointer-events-none absolute inset-y-0 w-px bg-white/35"
                    style={{ left: `${hoverInfo.ratio * 100}%` }}
                  />
                  <span
                    className="pointer-events-none absolute top-0.5 -translate-x-1/2 rounded bg-[#0d1018]/90 px-1 py-0.5 font-mono text-[9px] text-zinc-200 ring-1 ring-white/15"
                    style={{
                      left: `${Math.max(6, Math.min(94, hoverInfo.ratio * 100))}%`,
                    }}
                  >
                    {formatTimeMs(hoverInfo.audioMs)}
                  </span>
                </>
              )}
              {/* Crisp GPU Playhead Needle */}
              <div
                className="pointer-events-none absolute inset-y-0 w-0.5 bg-amber-400 shadow-[0_0_6px_#fbbf24]"
                style={{ left: `${playheadProgress * 100}%` }}
              />
            </div>
          </div>

          {/* Sync, Pitch Shift, Ratio & Volume Controls Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            {/* Backing Enable + Volume */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onUpdateBackingParams({ enabled: !backing.enabled })}
                className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                  backing.enabled
                    ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                    : 'border-white/10 bg-white/5 text-zinc-500'
                }`}
              >
                {backing.enabled ? (
                  <Volume2 className="h-3.5 w-3.5" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                )}
                <span>{backing.enabled ? t.backingEnabled : t.backingMuted}</span>
              </button>

              <input
                type="range"
                aria-label={t.backingVolume}
                min={0}
                max={1.5}
                step={0.05}
                value={backing.volume}
                onChange={(e) => onUpdateBackingParams({ volume: Number(e.target.value) })}
                className="studio-slider w-24"
              />
              <span className="w-9 font-mono text-[11px] text-zinc-400">
                {Math.round(backing.volume * 100)}%
              </span>
            </div>

            {/* Pitch Shift (-6 to +6 semitones) */}
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-zinc-400">{t.backingPitch}</span>
              <button
                type="button"
                onClick={() =>
                  onUpdateBackingParams({ pitchSemitones: backing.pitchSemitones - 1 })
                }
                className="h-6 w-6 rounded border border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"
              >
                -
              </button>
              <button
                type="button"
                onClick={() => onUpdateBackingParams({ pitchSemitones: 0 })}
                title={backing.pitchSemitones !== 0 ? t.backingReset : undefined}
                className={`w-10 rounded py-0.5 text-center font-mono text-[11px] font-semibold transition ${
                  backing.pitchSemitones !== 0
                    ? 'cursor-pointer text-sky-300 hover:bg-sky-500/15'
                    : 'text-zinc-300'
                }`}
              >
                {backing.pitchSemitones > 0
                  ? `+${backing.pitchSemitones}st`
                  : `${backing.pitchSemitones}st`}
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateBackingParams({ pitchSemitones: backing.pitchSemitones + 1 })
                }
                className="h-6 w-6 rounded border border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"
              >
                +
              </button>
            </div>

            {/* Sync Offset (ms) */}
            <div className="flex items-center gap-1">
              <span className="mr-0.5 text-[11px] text-zinc-400">{t.backingOffset}</span>
              <button
                type="button"
                onClick={() => onUpdateBackingParams({ offsetMs: backing.offsetMs - 50 })}
                className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 hover:bg-white/10"
              >
                -50
              </button>
              <button
                type="button"
                onClick={() => onUpdateBackingParams({ offsetMs: backing.offsetMs - 10 })}
                className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 hover:bg-white/10"
              >
                -10
              </button>
              <span className="w-16 text-center font-mono text-[11px] text-amber-300">
                {backing.offsetMs >= 0 ? `+${backing.offsetMs}` : backing.offsetMs}ms
              </span>
              <button
                type="button"
                onClick={() => onUpdateBackingParams({ offsetMs: backing.offsetMs + 10 })}
                className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 hover:bg-white/10"
              >
                +10
              </button>
              <button
                type="button"
                onClick={() => onUpdateBackingParams({ offsetMs: backing.offsetMs + 50 })}
                className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 hover:bg-white/10"
              >
                +50
              </button>
              {backing.offsetMs !== 0 && (
                <button
                  type="button"
                  onClick={() => onUpdateBackingParams({ offsetMs: 0 })}
                  className="ml-0.5 text-[10px] text-zinc-500 underline hover:text-zinc-200"
                >
                  {t.backingReset}
                </button>
              )}
            </div>

            {/* Fine Tempo Sync Ratio */}
            <div className="hidden items-center gap-1 lg:flex">
              <span className="text-[11px] text-zinc-400">{t.backingRatio}</span>
              <button
                type="button"
                onClick={() => onUpdateBackingParams({ syncRatio: backing.syncRatio - 0.005 })}
                className="h-6 w-6 rounded border border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10"
              >
                -
              </button>
              <button
                type="button"
                onClick={() => onUpdateBackingParams({ syncRatio: 1.0 })}
                title={Math.abs(backing.syncRatio - 1.0) > 0.0005 ? t.backingReset : undefined}
                className={`w-12 rounded py-0.5 text-center font-mono text-[11px] transition ${
                  Math.abs(backing.syncRatio - 1.0) > 0.0005
                    ? 'cursor-pointer font-semibold text-amber-300 hover:bg-amber-500/15'
                    : 'text-zinc-300'
                }`}
              >
                {backing.syncRatio.toFixed(3)}x
              </button>
              <button
                type="button"
                onClick={() => onUpdateBackingParams({ syncRatio: backing.syncRatio + 0.005 })}
                className="h-6 w-6 rounded border border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10"
              >
                +
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
