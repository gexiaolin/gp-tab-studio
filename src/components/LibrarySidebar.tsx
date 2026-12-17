import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileMusic,
  FolderOpen,
  FolderSearch,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { DEMO_SCORES } from '@/data/demoScores';
import { useI18n } from '@/i18n/useI18n';
import { useStudioStore } from '@/store/useStudioStore';
import type { StoredTab } from '@/types/tab';
import { ACCEPTED_TAB_EXTENSIONS, formatFileSize } from '@/utils/music';
import { isTauriDesktop, type ScannedTabEntry } from '@/utils/tauriBridge';

interface LibrarySidebarProps {
  onImportFiles: (files: FileList | File[]) => Promise<void>;
  onOpenNativeFiles: () => Promise<void>;
  desktopFolderPath: string | null;
  desktopFolderFiles: ScannedTabEntry[];
  isScanningFolder: boolean;
  onPickDesktopFolder: () => Promise<void>;
  onRefreshDesktopFolder: () => Promise<void>;
  onClearDesktopFolder: () => void;
  onOpenDiskTab: (entry: ScannedTabEntry) => Promise<void>;
  onSelectTab: (tab: StoredTab) => void;
  onToggleFavorite: (id: string) => Promise<void>;
  onDeleteTab: (id: string) => Promise<void>;
}

export function LibrarySidebar({
  onImportFiles,
  onOpenNativeFiles,
  desktopFolderPath,
  desktopFolderFiles,
  isScanningFolder,
  onPickDesktopFolder,
  onRefreshDesktopFolder,
  onClearDesktopFolder,
  onOpenDiskTab,
  onSelectTab,
  onToggleFavorite,
  onDeleteTab,
}: LibrarySidebarProps) {
  const { t } = useI18n();
  const showLibrary = useStudioStore((s) => s.showLibrary);
  const toggleLibrary = useStudioStore((s) => s.toggleLibrary);
  const localTabs = useStudioStore((s) => s.localTabs);
  const activeTab = useStudioStore((s) => s.activeTab);

  const [query, setQuery] = useState('');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const desktopMode = isTauriDesktop();

  useEffect(() => {
    if (!confirmDeleteId) return;
    const timer = window.setTimeout(() => setConfirmDeleteId(null), 3000);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteId]);

  const normalizedQuery = query.trim().toLowerCase();

  const filteredDesktopFiles = useMemo(() => {
    if (onlyFavorites) return [];
    if (!normalizedQuery) return desktopFolderFiles;
    return desktopFolderFiles.filter(
      (entry) =>
        entry.fileName.toLowerCase().includes(normalizedQuery) ||
        entry.relativePath.toLowerCase().includes(normalizedQuery)
    );
  }, [desktopFolderFiles, onlyFavorites, normalizedQuery]);

  const filteredLocalTabs = useMemo(() => {
    return localTabs.filter((tab) => {
      if (onlyFavorites && !tab.favorite) return false;
      if (!normalizedQuery) return true;
      return (
        tab.title.toLowerCase().includes(normalizedQuery) ||
        tab.artist.toLowerCase().includes(normalizedQuery) ||
        tab.fileName.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [localTabs, onlyFavorites, normalizedQuery]);

  const filteredDemos = useMemo(() => {
    if (onlyFavorites) return [];
    if (!normalizedQuery) return DEMO_SCORES;
    return DEMO_SCORES.filter(
      (tab) =>
        tab.title.toLowerCase().includes(normalizedQuery) ||
        tab.artist.toLowerCase().includes(normalizedQuery) ||
        (tab.tags ?? []).some((tag) => tag.toLowerCase().includes(normalizedQuery))
    );
  }, [onlyFavorites, normalizedQuery]);

  if (!showLibrary) return null;

  const folderDisplayName = desktopFolderPath
    ? desktopFolderPath.split(/[\\/]/).filter(Boolean).pop() || desktopFolderPath
    : '';

  return (
    <>
      <div
        className="fixed inset-0 z-20 bg-black/50 backdrop-blur-[1px] lg:hidden"
        onClick={toggleLibrary}
      />
      <aside className="absolute inset-y-0 left-0 z-30 flex w-72 shrink-0 flex-col border-r border-white/10 bg-[#10141e] shadow-2xl shadow-black/60 select-none lg:static lg:shadow-none">
        {/* Drop Zone */}
        <div className="space-y-2 p-3 pb-2">
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={ACCEPTED_TAB_EXTENSIONS}
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                void onImportFiles(e.target.files);
                e.target.value = '';
              }
            }}
          />
          <div
            onClick={() => {
              if (desktopMode) {
                void onOpenNativeFiles();
              } else {
                inputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files.length > 0) {
                void onImportFiles(e.dataTransfer.files);
              }
            }}
            className={`group cursor-pointer rounded-xl border border-dashed p-3.5 text-center transition ${
              isDragging
                ? 'border-amber-400 bg-amber-500/15'
                : 'border-white/15 bg-white/[0.03] hover:border-amber-500/50 hover:bg-amber-500/[0.06]'
            }`}
          >
            <Upload className="mx-auto mb-1.5 h-5 w-5 text-amber-400 transition group-hover:-translate-y-0.5" />
            <div className="text-xs font-semibold text-zinc-200">{t.dropZoneTitle}</div>
            <div className="mt-1 text-[11px] text-zinc-400">{t.dropZoneSub}</div>
          </div>

          {desktopMode && (
            <button
              type="button"
              onClick={() => void onPickDesktopFolder()}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs font-medium text-sky-300 transition hover:bg-sky-500/20"
            >
              <FolderSearch className="h-3.5 w-3.5" />
              {desktopFolderPath ? t.switchFolder : t.linkFolder}
            </button>
          )}
        </div>

        {/* Search & Favorites Filter */}
        <div className="flex items-center gap-1.5 px-3 pb-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="h-8 w-full rounded-lg border border-white/10 bg-[#171c29] pr-7 pl-8 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-amber-500/60"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-zinc-500 hover:bg-white/10 hover:text-zinc-200"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setOnlyFavorites((v) => !v)}
            title={t.onlyFavorites}
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition ${
              onlyFavorites
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-400'
                : 'border-white/10 bg-[#171c29] text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Star className={`h-3.5 w-3.5 ${onlyFavorites ? 'fill-amber-400' : ''}`} />
          </button>
        </div>

        {/* Scrollable Tab Lists */}
        <div className="flex-1 space-y-4 overflow-y-auto px-3 py-2">
          {/* Desktop Linked Folder Section */}
          {desktopMode && desktopFolderPath && (
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-1 px-1">
                <span
                  title={desktopFolderPath}
                  className="flex min-w-0 items-center gap-1 truncate text-[11px] font-semibold tracking-wide text-sky-300"
                >
                  <FolderOpen className="h-3 w-3 shrink-0" />
                  <span className="truncate">{folderDisplayName}</span>
                  <span className="shrink-0 text-zinc-500">({filteredDesktopFiles.length})</span>
                </span>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => void onRefreshDesktopFolder()}
                    title={t.rescanFolder}
                    className="rounded p-1 text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100"
                  >
                    <RefreshCw className={`h-3 w-3 ${isScanningFolder ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={onClearDesktopFolder}
                    title={t.unlinkFolder}
                    className="rounded p-1 text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              </div>

              {filteredDesktopFiles.length === 0 ? (
                <div className="rounded-lg border border-white/5 bg-white/[0.02] px-3 py-3 text-center text-[11px] text-zinc-500">
                  {isScanningFolder ? t.scanningFolder : t.noTabsInFolder}
                </div>
              ) : (
                <ul className="max-h-56 space-y-1 overflow-y-auto pr-0.5">
                  {filteredDesktopFiles.map((entry) => {
                    const isActive = activeTab.id === `disk:${entry.path}`;
                    return (
                      <li key={entry.path}>
                        <button
                          type="button"
                          onClick={() => void onOpenDiskTab(entry)}
                          title={entry.relativePath}
                          className={`flex w-full items-start gap-2 rounded-lg border px-2.5 py-1.5 text-left transition ${
                            isActive
                              ? 'border-sky-500/45 bg-sky-500/15'
                              : 'border-transparent hover:border-white/10 hover:bg-white/[0.04]'
                          }`}
                        >
                          <FileMusic
                            className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                              isActive ? 'text-sky-300' : 'text-zinc-500'
                            }`}
                          />
                          <div className="min-w-0 flex-1">
                            <div
                              className={`truncate text-xs font-medium ${
                                isActive ? 'text-sky-200' : 'text-zinc-200'
                              }`}
                            >
                              {entry.fileName}
                            </div>
                            <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-500">
                              <span className="truncate">{entry.relativePath}</span>
                              <span className="shrink-0 font-mono">
                                {formatFileSize(entry.size)}
                              </span>
                            </div>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {/* Local IndexedDB Library */}
          <div>
            <div className="mb-1.5 flex items-center justify-between px-1">
              <span className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                {t.myLocalLibrary} ({filteredLocalTabs.length})
              </span>
            </div>

            {filteredLocalTabs.length === 0 ? (
              <div className="rounded-lg border border-white/5 bg-white/[0.02] px-3 py-4 text-center text-xs text-zinc-500">
                {localTabs.length === 0 ? t.emptyLocalLibrary : t.noMatchingTabs}
              </div>
            ) : (
              <ul className="space-y-1">
                {filteredLocalTabs.map((tab) => {
                  const isActive = activeTab.id === tab.id;
                  return (
                    <li key={tab.id}>
                      <div
                        onClick={() => onSelectTab(tab)}
                        className={`group flex cursor-pointer items-start justify-between gap-2 rounded-lg border px-2.5 py-2 transition ${
                          isActive
                            ? 'border-amber-500/40 bg-amber-500/12'
                            : 'border-transparent hover:border-white/10 hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className="flex min-w-0 items-start gap-2">
                          <FileMusic
                            className={`mt-0.5 h-4 w-4 shrink-0 ${
                              isActive ? 'text-amber-400' : 'text-zinc-500'
                            }`}
                          />
                          <div className="min-w-0">
                            <div
                              className={`truncate text-xs font-medium ${
                                isActive ? 'text-amber-200' : 'text-zinc-200'
                              }`}
                            >
                              {tab.title}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-500">
                              <span className="truncate">{tab.artist || tab.fileName}</span>
                              <span className="shrink-0 rounded bg-white/5 px-1 font-mono text-[10px] uppercase text-zinc-400">
                                {tab.format}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onToggleFavorite(tab.id);
                            }}
                            title={tab.favorite ? t.favoriteRemove : t.favoriteAdd}
                            className={`rounded p-1 transition ${
                              tab.favorite
                                ? 'text-amber-400'
                                : 'text-zinc-500 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 hover:text-amber-300'
                            }`}
                          >
                            <Star
                              className={`h-3.5 w-3.5 ${tab.favorite ? 'fill-amber-400' : ''}`}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (confirmDeleteId === tab.id) {
                                setConfirmDeleteId(null);
                                void onDeleteTab(tab.id);
                              } else {
                                setConfirmDeleteId(tab.id);
                              }
                            }}
                            title={
                              confirmDeleteId === tab.id
                                ? t.confirmRemoveTab
                                : t.removeFromLibrary
                            }
                            className={`rounded transition ${
                              confirmDeleteId === tab.id
                                ? 'bg-rose-500 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-950'
                                : 'p-1 text-zinc-500 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 hover:bg-rose-500/15 hover:text-rose-400'
                            }`}
                          >
                            {confirmDeleteId === tab.id ? (
                              t.confirmDeleteShort
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Built-in Copyright-Free Demos */}
          {filteredDemos.length > 0 && (
            <div>
              <div className="mb-1.5 flex items-center justify-between px-1">
                <span className="flex items-center gap-1 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                  <Sparkles className="h-3 w-3 text-amber-400" />
                  {t.builtInDemos}
                </span>
              </div>

              <ul className="space-y-1.5">
                {filteredDemos.map((demo) => {
                  const isActive = activeTab.id === demo.id;
                  return (
                    <li key={demo.id}>
                      <button
                        type="button"
                        onClick={() => onSelectTab(demo)}
                        className={`w-full rounded-lg border px-2.5 py-2 text-left transition ${
                          isActive
                            ? 'border-amber-500/40 bg-amber-500/12'
                            : 'border-white/5 bg-white/[0.02] hover:border-white/15 hover:bg-white/[0.05]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`truncate text-xs font-medium ${
                              isActive ? 'text-amber-200' : 'text-zinc-200'
                            }`}
                          >
                            {demo.title}
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                            {demo.bpm} BPM
                          </span>
                        </div>
                        {demo.tags && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {demo.tags.map((tag) => (
                              <span
                                key={tag}
                                className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-zinc-400"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        {/* Privacy & Local-First Footer */}
        <div className="border-t border-white/10 bg-[#0d1018] px-3 py-2.5">
          <div className="flex items-start gap-2 text-[11px] leading-relaxed text-zinc-400">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>
              <strong className="text-zinc-300">
                {desktopMode ? t.privacyDesktopTitle : t.privacyWebTitle}
              </strong>
              ：{desktopMode ? t.privacyDesktopDesc : t.privacyWebDesc}
            </span>
          </div>
        </div>
      </aside>
    </>
  );
}
