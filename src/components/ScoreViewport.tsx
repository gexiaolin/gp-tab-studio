import { useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  BookmarkPlus,
  Download,
  Flag,
  Loader2,
  Printer,
  Repeat,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useI18n } from '@/i18n/useI18n';
import { useStudioStore } from '@/store/useStudioStore';
import type { PracticeBookmark, SectionMarker } from '@/types/tab';

interface ScoreViewportProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
  scrollElementRef: React.RefObject<HTMLDivElement | null>;
  onImportFiles: (files: FileList | File[]) => Promise<void>;
  onClearSelectionRange: () => void;
  onPrintScore: () => void;
  onDownloadMidi: () => void;
  onSelectTrack: (trackIndex: number) => void;
  onJumpToSection: (section: SectionMarker) => void;
  onLoopSection: (section: SectionMarker) => void;
  onSaveBookmark: (name: string) => Promise<void>;
  onApplyBookmark: (bookmark: PracticeBookmark) => void;
  onDeleteBookmark: (id: string) => Promise<void>;
}

export function ScoreViewport({
  containerRef,
  scrollElementRef,
  onImportFiles,
  onClearSelectionRange,
  onPrintScore,
  onDownloadMidi,
  onSelectTrack,
  onJumpToSection,
  onLoopSection,
  onSaveBookmark,
  onApplyBookmark,
  onDeleteBookmark,
}: ScoreViewportProps) {
  const { t } = useI18n();
  const [isDragOver, setIsDragOver] = useState(false);
  const [showBookmarksMenu, setShowBookmarksMenu] = useState(false);
  const [bookmarkName, setBookmarkName] = useState('');

  const isLoadingScore = useStudioStore((s) => s.isLoadingScore);
  const errorMessage = useStudioStore((s) => s.errorMessage);
  const paperTheme = useStudioStore((s) => s.paperTheme);
  const tracks = useStudioStore((s) => s.tracks);
  const sections = useStudioStore((s) => s.sections);
  const bookmarks = useStudioStore((s) => s.bookmarks);
  const currentBarIndex = useStudioStore((s) => s.currentBarIndex);
  const hasSelectionRange = useStudioStore((s) => s.hasSelectionRange);
  const selectionStartBar = useStudioStore((s) => s.selectionStartBar);
  const selectionEndBar = useStudioStore((s) => s.selectionEndBar);
  const speedTrainer = useStudioStore((s) => s.speedTrainer);
  const playbackSpeed = useStudioStore((s) => s.playbackSpeed);
  const activeTab = useStudioStore((s) => s.activeTab);
  const setShowCapoModal = useStudioStore((s) => s.setShowCapoModal);

  const currentBarNumber = currentBarIndex + 1;

  const handleSaveCurrentBookmark = async (e: React.FormEvent) => {
    e.preventDefault();
    const fallbackName =
      selectionStartBar && selectionEndBar
        ? `${t.barRange(selectionStartBar, selectionEndBar)} (${Math.round(playbackSpeed * 100)}%)`
        : `Loop (${Math.round(playbackSpeed * 100)}%)`;
    const finalName = bookmarkName.trim() || fallbackName;
    await onSaveBookmark(finalName);
    setBookmarkName('');
  };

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
      {/* Context Sub-Toolbar: Quick Track Pills + A-B Selection / Bookmarks + Export */}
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
                <span className="max-w-[140px] truncate">{track.name}</span>
                {track.mute && <span className="text-[10px] text-rose-400">(M)</span>}
                {track.solo && <span className="text-[10px] text-emerald-400">(S)</span>}
              </button>
            ))
          ) : (
            <span className="text-[11px] text-zinc-500">
              {activeTab.description || t.dragHint}
            </span>
          )}
        </div>

        {/* Right: Active Loop Range / Bookmarks / Export Actions */}
        <div className="flex shrink-0 items-center gap-2">
          {speedTrainer.enabled && (
            <span className="flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
              {t.speedTrainingBadge(
                Math.round(playbackSpeed * 100),
                Math.round(speedTrainer.targetSpeed * 100)
              )}
            </span>
          )}

          {hasSelectionRange ? (
            <div className="flex items-center gap-1.5">
              <span className="flex items-center gap-1.5 rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-300">
                <Repeat className="h-3 w-3" />
                {t.abSelection}
                {selectionStartBar && selectionEndBar
                  ? ` · ${t.barRange(selectionStartBar, selectionEndBar)}`
                  : ''}
                <button
                  type="button"
                  onClick={onClearSelectionRange}
                  title={t.clearSelection}
                  className="ml-0.5 rounded-full p-0.5 hover:bg-sky-400/20"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
              <button
                type="button"
                onClick={() => setShowBookmarksMenu(true)}
                title={t.saveSelectionBookmark}
                className="flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300 transition hover:bg-emerald-500/25"
              >
                <BookmarkPlus className="h-3 w-3" />
                <span>{t.saveBookmarkBtn}</span>
              </button>
            </div>
          ) : (
            <span className="hidden text-[11px] text-zinc-500 2xl:inline">{t.dragHint}</span>
          )}

          {/* Practice Bookmarks Popover Button */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowBookmarksMenu((v) => !v)}
              title={t.bookmarksTitle}
              className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition ${
                showBookmarksMenu || bookmarks.length > 0
                  ? 'border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                  : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10 hover:text-zinc-100'
              }`}
            >
              <Bookmark className="h-3 w-3" />
              <span className="hidden sm:inline">{t.bookmarksLabel}</span>
              {bookmarks.length > 0 && (
                <span className="rounded bg-amber-500/25 px-1 font-mono text-[10px]">
                  {bookmarks.length}
                </span>
              )}
            </button>

            {showBookmarksMenu && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setShowBookmarksMenu(false)}
                />
                <div className="absolute right-0 z-50 mt-2 w-80 rounded-xl border border-white/15 bg-[#161b28] p-3.5 shadow-2xl shadow-black/60">
                  <div className="mb-2.5 flex items-center justify-between">
                    <span className="text-xs font-semibold text-zinc-100">
                      {t.bookmarksTitle}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowBookmarksMenu(false)}
                      className="rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Quick Save Form when an A-B selection is active */}
                  {hasSelectionRange && selectionStartBar && selectionEndBar && (
                    <form
                      onSubmit={(e) => void handleSaveCurrentBookmark(e)}
                      className="mb-3 space-y-2 rounded-lg border border-emerald-500/30 bg-emerald-500/[0.07] p-2.5"
                    >
                      <div className="flex items-center justify-between text-[11px] text-emerald-300">
                        <span>{t.barRange(selectionStartBar, selectionEndBar)}</span>
                        <span className="font-mono">{Math.round(playbackSpeed * 100)}%</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={bookmarkName}
                          onChange={(e) => setBookmarkName(e.target.value)}
                          placeholder={t.bookmarkNamePlaceholder}
                          className="h-7 min-w-0 flex-1 rounded-md border border-white/15 bg-[#0d1018] px-2 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-emerald-400"
                        />
                        <button
                          type="submit"
                          className="h-7 shrink-0 rounded-md bg-emerald-500 px-2.5 text-[11px] font-semibold text-zinc-950 hover:bg-emerald-400"
                        >
                          {t.saveBookmarkBtn}
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Saved Bookmarks List */}
                  {bookmarks.length === 0 ? (
                    <p className="rounded-lg border border-white/5 bg-white/[0.02] p-3 text-[11px] leading-relaxed text-zinc-400">
                      {t.bookmarkEmpty}
                    </p>
                  ) : (
                    <ul className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
                      {bookmarks.map((bm) => (
                        <li key={bm.id}>
                          <div
                            onClick={() => {
                              onApplyBookmark(bm);
                              setShowBookmarksMenu(false);
                            }}
                            title={t.bookmarkApplyTip}
                            className="group flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-2 transition hover:border-amber-500/40 hover:bg-amber-500/10"
                          >
                            <div className="min-w-0">
                              <div className="truncate text-xs font-medium text-zinc-100">
                                {bm.name}
                              </div>
                              <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-zinc-400">
                                <span>{t.barRange(bm.startBar, bm.endBar)}</span>
                                <span className="text-amber-400">
                                  {Math.round(bm.speed * 100)}%
                                </span>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void onDeleteBookmark(bm.id);
                              }}
                              title={t.bookmarkDelete}
                              className="rounded p-1 text-zinc-500 opacity-70 transition hover:bg-rose-500/15 hover:text-rose-400 group-hover:opacity-100"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            )}
          </div>

          <div className="h-3.5 w-px bg-white/10" />

          <button
            type="button"
            onClick={() => setShowCapoModal(true)}
            title={t.capoHelperTooltip}
            className="flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-300 transition hover:bg-amber-500/20"
          >
            <Sparkles className="h-3 w-3" />
            <span className="hidden sm:inline">{t.capoHelper}</span>
          </button>

          <button
            type="button"
            onClick={onDownloadMidi}
            title={t.exportMidi}
            className="flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-zinc-300 transition hover:bg-white/10 hover:text-zinc-100"
          >
            <Download className="h-3 w-3" />
            <span className="hidden sm:inline">MIDI</span>
          </button>

          <button
            type="button"
            onClick={onPrintScore}
            title={t.printPdfTitle}
            className="flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-zinc-300 transition hover:bg-white/10 hover:text-zinc-100"
          >
            <Printer className="h-3 w-3" />
            <span className="hidden sm:inline">{t.printPdf}</span>
          </button>
        </div>
      </div>

      {/* Section Navigation Bar (shown whenever the score has Section Markers) */}
      {sections.length > 0 && (
        <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-white/5 bg-[#0e121c] px-4 py-1.5 text-xs">
          <span
            title={t.sectionClickTip}
            className="flex shrink-0 items-center gap-1 text-[11px] font-medium text-zinc-500"
          >
            <Flag className="h-3 w-3 text-amber-400/80" />
            {t.sectionsLabel}:
          </span>
          <div className="flex items-center gap-1.5">
            {sections.map((section) => {
              const isCurrent =
                currentBarNumber >= section.startBar && currentBarNumber <= section.endBar;
              return (
                <div
                  key={`${section.index}-${section.startBar}`}
                  className={`flex shrink-0 items-center overflow-hidden rounded-full border text-[11px] transition ${
                    isCurrent
                      ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                      : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:border-white/20 hover:bg-white/[0.07]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onJumpToSection(section)}
                    className="flex items-center gap-1.5 px-2.5 py-0.5 font-medium"
                  >
                    {section.marker && section.marker !== section.text && (
                      <span className="font-mono text-[10px] font-bold text-amber-400">
                        {section.marker}
                      </span>
                    )}
                    <span>{section.text}</span>
                    <span className="font-mono text-[10px] text-zinc-500">
                      B{section.startBar}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onLoopSection(section)}
                    title={t.loopThisSection}
                    className="border-l border-white/10 px-1.5 py-0.5 text-zinc-400 transition hover:bg-sky-500/20 hover:text-sky-300"
                  >
                    <Repeat className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Scrollable Score Host Container */}
      <div ref={scrollElementRef} className="relative isolate flex-1 overflow-auto p-4 sm:p-6">
        <div
          className={`mx-auto min-h-full max-w-[1160px] rounded-2xl border transition-colors ${
            paperTheme === 'dark'
              ? 'score-surface-dark border-white/10 bg-[#131722] shadow-2xl shadow-black/50'
              : 'border-zinc-200/80 bg-[#fcfbf7] shadow-2xl shadow-black/40'
          } p-3 sm:p-6`}
        >
          {/* alphaTab mounts directly here */}
          <div ref={containerRef} className="min-h-[420px] w-full min-w-[280px]" />
        </div>

        {/* Loading Overlay */}
        {isLoadingScore && !errorMessage && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-[#0c0f16]/65 backdrop-blur-[2px]">
            <div className="flex items-center gap-3 rounded-xl border border-white/15 bg-[#151a26] px-5 py-3.5 shadow-2xl">
              <Loader2 className="h-5 w-5 animate-spin text-amber-400" />
              <div className="text-sm font-medium text-zinc-200">{t.loadingScore}</div>
            </div>
          </div>
        )}

        {/* Error Panel */}
        {errorMessage && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0c0f16]/80 p-6 backdrop-blur-sm">
            <div className="max-w-md rounded-2xl border border-rose-500/30 bg-[#181520] p-6 text-center shadow-2xl">
              <AlertCircle className="mx-auto mb-3 h-8 w-8 text-rose-400" />
              <h2 className="text-base font-semibold text-zinc-100">{t.scoreLoadErrorTitle}</h2>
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
            <div className="text-lg font-bold text-amber-200">{t.dropOverlayTitle}</div>
            <p className="mt-1 text-xs text-zinc-300">{t.dropOverlaySub}</p>
          </div>
        </div>
      )}
    </main>
  );
}
