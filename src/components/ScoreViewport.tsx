import { useState } from 'react';
import {
  AlertCircle,
  Download,
  Loader2,
  Printer,
  Repeat,
  Upload,
  X,
} from 'lucide-react';
import { useStudioStore } from '@/store/useStudioStore';

interface ScoreViewportProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
  scrollElementRef: React.RefObject<HTMLDivElement | null>;
  onImportFiles: (files: FileList | File[]) => Promise<void>;
  onClearSelectionRange: () => void;
  onPrintScore: () => void;
  onDownloadMidi: () => void;
  onSelectTrack: (trackIndex: number) => void;
}

export function ScoreViewport({
  containerRef,
  scrollElementRef,
  onImportFiles,
  onClearSelectionRange,
  onPrintScore,
  onDownloadMidi,
  onSelectTrack,
}: ScoreViewportProps) {
  const [isDragOver, setIsDragOver] = useState(false);

  const isLoadingScore = useStudioStore((s) => s.isLoadingScore);
  const errorMessage = useStudioStore((s) => s.errorMessage);
  const paperTheme = useStudioStore((s) => s.paperTheme);
  const tracks = useStudioStore((s) => s.tracks);
  const hasSelectionRange = useStudioStore((s) => s.hasSelectionRange);
  const selectionStartBar = useStudioStore((s) => s.selectionStartBar);
  const selectionEndBar = useStudioStore((s) => s.selectionEndBar);
  const speedTrainer = useStudioStore((s) => s.speedTrainer);
  const playbackSpeed = useStudioStore((s) => s.playbackSpeed);
  const activeTab = useStudioStore((s) => s.activeTab);

  return (
    <main
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[#0c0f16]"
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragOver) setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setIsDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        if (e.dataTransfer.files.length > 0) {
          void onImportFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* Context Sub-Toolbar: Quick Track Pills + A-B Selection Badge + Export */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#10141f]/90 px-4 py-1.5 text-xs">
        {/* Left: Quick Track Switcher Pills */}
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {tracks.length > 0 ? (
            tracks.map((track) => (
              <button
                key={track.index}
                type="button"
                onClick={() => onSelectTrack(track.index)}
                className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                  track.selected
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                    : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
                }`}
              >
                <span className="truncate max-w-[140px]">{track.name}</span>
                {track.mute && <span className="text-[10px] text-rose-400">(M)</span>}
                {track.solo && <span className="text-[10px] text-emerald-400">(S)</span>}
              </button>
            ))
          ) : (
            <span className="text-[11px] text-zinc-500">
              {activeTab.description || '在谱面上按住拖拽小节可快速创建 A-B 练琴循环选区'}
            </span>
          )}
        </div>

        {/* Right: Active Loop Range / Speed Trainer Status & Export Actions */}
        <div className="flex shrink-0 items-center gap-2">
          {speedTrainer.enabled && (
            <span className="flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
              提速中 {Math.round(playbackSpeed * 100)}% → {Math.round(speedTrainer.targetSpeed * 100)}%
            </span>
          )}

          {hasSelectionRange ? (
            <span className="flex items-center gap-1.5 rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-300">
              <Repeat className="h-3 w-3" />
              A-B 选区
              {selectionStartBar && selectionEndBar
                ? `：第 ${selectionStartBar}-${selectionEndBar} 小节`
                : ''}
              <button
                type="button"
                onClick={onClearSelectionRange}
                title="清除选区"
                className="ml-0.5 rounded-full p-0.5 hover:bg-sky-400/20"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ) : (
            <span className="hidden text-[11px] text-zinc-500 xl:inline">
              提示：在谱面拖选小节可设 A-B 循环
            </span>
          )}

          <div className="h-3.5 w-px bg-white/10" />

          <button
            type="button"
            onClick={onDownloadMidi}
            title="导出 MIDI 文件"
            className="flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-zinc-300 transition hover:bg-white/10 hover:text-zinc-100"
          >
            <Download className="h-3 w-3" />
            <span className="hidden sm:inline">MIDI</span>
          </button>

          <button
            type="button"
            onClick={onPrintScore}
            title="打印或另存为 PDF"
            className="flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-zinc-300 transition hover:bg-white/10 hover:text-zinc-100"
          >
            <Printer className="h-3 w-3" />
            <span className="hidden sm:inline">打印 / PDF</span>
          </button>
        </div>
      </div>

      {/* Scrollable Score Host Container */}
      <div
        ref={scrollElementRef}
        className="relative flex-1 overflow-auto p-4 sm:p-6"
      >
        <div
          className={`mx-auto min-h-full max-w-[1160px] rounded-2xl border transition-colors ${
            paperTheme === 'dark'
              ? 'score-surface-dark border-white/10 bg-[#131722] shadow-2xl shadow-black/50'
              : 'border-zinc-200/80 bg-[#fcfbf7] shadow-2xl shadow-black/40'
          } p-3 sm:p-6`}
        >
          {/* alphaTab mounts directly here */}
          <div ref={containerRef} className="w-full min-w-[280px] min-h-[420px]" />
        </div>

        {/* Loading Overlay */}
        {isLoadingScore && !errorMessage && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-[#0c0f16]/65 backdrop-blur-[2px]">
            <div className="flex items-center gap-3 rounded-xl border border-white/15 bg-[#151a26] px-5 py-3.5 shadow-2xl">
              <Loader2 className="h-5 w-5 animate-spin text-amber-400" />
              <div className="text-sm font-medium text-zinc-200">正在解析与排版曲谱...</div>
            </div>
          </div>
        )}

        {/* Error Panel */}
        {errorMessage && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0c0f16]/80 p-6 backdrop-blur-sm">
            <div className="max-w-md rounded-2xl border border-rose-500/30 bg-[#181520] p-6 text-center shadow-2xl">
              <AlertCircle className="mx-auto mb-3 h-8 w-8 text-rose-400" />
              <h2 className="text-base font-semibold text-zinc-100">曲谱加载遇到问题</h2>
              <p className="mt-2 text-xs leading-relaxed text-zinc-400">{errorMessage}</p>
            </div>
          </div>
        )}
      </div>

      {/* Full-viewport Drag & Drop Overlay */}
      {isDragOver && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-[#0d1017]/85 backdrop-blur-sm">
          <div className="rounded-2xl border-2 border-dashed border-amber-400 bg-amber-500/10 px-12 py-10 text-center shadow-2xl">
            <Upload className="mx-auto mb-3 h-10 w-10 text-amber-400" />
            <div className="text-lg font-bold text-amber-200">松开即可导入曲谱</div>
            <p className="mt-1 text-xs text-zinc-300">
              纯本地浏览器解析，支持 .gp / .gp5 / .gpx / .gp3 / .gp4 / .tex / .xml
            </p>
          </div>
        </div>
      )}
    </main>
  );
}
