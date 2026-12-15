import { useRef, useState } from 'react';
import {
  Code2,
  Eye,
  FolderOpen,
  Guitar,
  Keyboard,
  LayoutList,
  Moon,
  PanelLeft,
  SlidersHorizontal,
  Sun,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useStudioStore } from '@/store/useStudioStore';
import { ACCEPTED_TAB_EXTENSIONS } from '@/utils/music';
import { isTauriDesktop } from '@/utils/tauriBridge';
import type { NotationProfile, ScoreLayoutMode } from '@/types/tab';

interface HeaderBarProps {
  onImportFiles: (files: FileList | File[]) => Promise<void>;
  onOpenNativeFiles?: () => Promise<void>;
  wakeLockSupported: boolean;
  wakeLockActive: boolean;
  onToggleWakeLock: () => void;
}

export function HeaderBar({
  onImportFiles,
  onOpenNativeFiles,
  wakeLockSupported,
  wakeLockActive,
  onToggleWakeLock,
}: HeaderBarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [showViewMenu, setShowViewMenu] = useState(false);
  const desktopMode = isTauriDesktop();

  const scoreTitle = useStudioStore((s) => s.scoreTitle);
  const scoreArtist = useStudioStore((s) => s.scoreArtist);
  const scoreTempo = useStudioStore((s) => s.scoreTempo);
  const activeTab = useStudioStore((s) => s.activeTab);
  const showLibrary = useStudioStore((s) => s.showLibrary);
  const showMixer = useStudioStore((s) => s.showMixer);
  const showFretboard = useStudioStore((s) => s.showFretboard);
  const zoom = useStudioStore((s) => s.zoom);
  const layoutMode = useStudioStore((s) => s.layoutMode);
  const notationProfile = useStudioStore((s) => s.notationProfile);
  const paperTheme = useStudioStore((s) => s.paperTheme);

  const toggleLibrary = useStudioStore((s) => s.toggleLibrary);
  const toggleMixer = useStudioStore((s) => s.toggleMixer);
  const toggleFretboard = useStudioStore((s) => s.toggleFretboard);
  const setZoom = useStudioStore((s) => s.setZoom);
  const setLayoutMode = useStudioStore((s) => s.setLayoutMode);
  const setNotationProfile = useStudioStore((s) => s.setNotationProfile);
  const setPaperTheme = useStudioStore((s) => s.setPaperTheme);
  const setShowAlphaTexModal = useStudioStore((s) => s.setShowAlphaTexModal);
  const setShowShortcutsModal = useStudioStore((s) => s.setShowShortcutsModal);

  return (
    <header className="relative z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-[#121621]/95 px-3 backdrop-blur-md">
      {/* Left: Brand & Library Toggle */}
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={toggleLibrary}
          title={showLibrary ? '隐藏曲谱库' : '显示曲谱库'}
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition ${
            showLibrary
              ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
              : 'border-white/10 bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100'
          }`}
        >
          <PanelLeft className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-amber-400 to-orange-500 text-zinc-950 shadow-sm shadow-amber-500/20">
            <Guitar className="h-4 w-4 stroke-[2.4]" />
          </div>
          <div className="hidden leading-tight md:block">
            <div className="flex items-center gap-1.5 text-sm font-bold tracking-tight text-zinc-100">
              <span>GP Tab Studio</span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                  desktopMode
                    ? 'bg-sky-500/20 text-sky-300'
                    : 'bg-white/10 text-amber-300'
                }`}
              >
                {desktopMode ? 'DESKTOP' : 'LOCAL'}
              </span>
            </div>
            <p className="text-[11px] text-zinc-400">纯前端本地吉他谱练琴工作室</p>
          </div>
        </div>
      </div>

      {/* Center: Active Score Metadata */}
      <div className="flex min-w-0 flex-1 flex-col items-center justify-center text-center">
        <div className="flex max-w-full items-center gap-2">
          <h1 className="truncate text-sm font-semibold text-zinc-100 sm:text-base">
            {scoreTitle || activeTab.title}
          </h1>
          <span className="hidden shrink-0 rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] uppercase text-zinc-400 sm:inline-block">
            .{activeTab.format}
          </span>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-zinc-400">
          <span className="truncate">{scoreArtist || activeTab.artist || '未知作者'}</span>
          <span className="text-zinc-600">•</span>
          <span className="shrink-0 font-mono text-amber-400/90">♩= {scoreTempo} BPM</span>
        </div>
      </div>

      {/* Right: Studio Actions */}
      <div className="flex shrink-0 items-center gap-1.5">
        <input
          ref={fileInputRef}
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

        <button
          type="button"
          onClick={() => {
            if (desktopMode && onOpenNativeFiles) {
              void onOpenNativeFiles();
            } else {
              fileInputRef.current?.click();
            }
          }}
          className="flex h-9 items-center gap-1.5 rounded-lg bg-amber-500 px-3 text-xs font-semibold text-zinc-950 shadow-sm shadow-amber-500/20 transition hover:bg-amber-400"
        >
          <FolderOpen className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">导入曲谱</span>
        </button>

        <button
          type="button"
          onClick={() => setShowAlphaTexModal(true)}
          title="AlphaTex 在线编谱器"
          className="flex h-9 items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 text-xs font-medium text-zinc-200 transition hover:bg-white/10"
        >
          <Code2 className="h-3.5 w-3.5 text-sky-400" />
          <span className="hidden lg:inline">AlphaTex</span>
        </button>

        {/* Display Settings Popover */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowViewMenu((v) => !v)}
            title="谱面显示设置"
            className={`flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
              showViewMenu
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                : 'border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10'
            }`}
          >
            <LayoutList className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">视图</span>
          </button>

          {showViewMenu && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setShowViewMenu(false)}
              />
              <div className="absolute right-0 z-50 mt-2 w-72 rounded-xl border border-white/15 bg-[#161b28] p-3.5 shadow-2xl shadow-black/60">
                <div className="mb-3 text-xs font-semibold text-zinc-200">谱面视图设置</div>

                {/* Zoom */}
                <div className="mb-3">
                  <div className="mb-1.5 flex items-center justify-between text-xs text-zinc-400">
                    <span>缩放比例</span>
                    <span className="font-mono text-amber-400">{Math.round(zoom * 100)}%</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setZoom(zoom - 0.1)}
                      className="rounded border border-white/10 bg-white/5 p-1 text-zinc-300 hover:bg-white/10"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <input
                      type="range"
                      min={0.6}
                      max={1.8}
                      step={0.05}
                      value={zoom}
                      onChange={(e) => setZoom(Number(e.target.value))}
                      className="studio-slider flex-1"
                    />
                    <button
                      type="button"
                      onClick={() => setZoom(zoom + 0.1)}
                      className="rounded border border-white/10 bg-white/5 p-1 text-zinc-300 hover:bg-white/10"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Layout Mode */}
                <div className="mb-3">
                  <div className="mb-1.5 text-xs text-zinc-400">排版方式</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'page', label: '竖向翻页' },
                        { id: 'horizontal', label: '横向流式' },
                      ] as { id: ScoreLayoutMode; label: string }[]
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setLayoutMode(item.id)}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                          layoutMode === item.id
                            ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                            : 'border-white/10 bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Notation Profile */}
                <div className="mb-3">
                  <div className="mb-1.5 text-xs text-zinc-400">乐谱谱表</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'default', label: '双谱' },
                        { id: 'tab', label: '仅六线' },
                        { id: 'score', label: '仅五线' },
                      ] as { id: NotationProfile; label: string }[]
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setNotationProfile(item.id)}
                        className={`rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
                          notationProfile === item.id
                            ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                            : 'border-white/10 bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Paper Theme */}
                <div>
                  <div className="mb-1.5 text-xs text-zinc-400">谱面背景</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPaperTheme('paper')}
                      className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                        paperTheme === 'paper'
                          ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                          : 'border-white/10 bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
                      }`}
                    >
                      <Sun className="h-3.5 w-3.5" />
                      护眼纸质
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaperTheme('dark')}
                      className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                        paperTheme === 'dark'
                          ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                          : 'border-white/10 bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
                      }`}
                    >
                      <Moon className="h-3.5 w-3.5" />
                      深色夜读
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Fretboard Toggle */}
        <button
          type="button"
          onClick={toggleFretboard}
          title={showFretboard ? '隐藏实时指板' : '显示实时指板'}
          className={`flex h-9 w-9 items-center justify-center rounded-lg border transition ${
            showFretboard
              ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
              : 'border-white/10 bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100'
          }`}
        >
          <Guitar className="h-4 w-4" />
        </button>

        {/* Screen Wake Lock Toggle (Great for iPad / Stand practice) */}
        {wakeLockSupported && (
          <button
            type="button"
            onClick={onToggleWakeLock}
            title={wakeLockActive ? '已开启练琴防息屏（点击关闭）' : '开启练琴防息屏'}
            className={`hidden h-9 w-9 items-center justify-center rounded-lg border transition sm:flex ${
              wakeLockActive
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-white/10 bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100'
            }`}
          >
            <Eye className="h-4 w-4" />
          </button>
        )}

        {/* Track Mixer Toggle */}
        <button
          type="button"
          onClick={toggleMixer}
          title={showMixer ? '隐藏音轨混音器' : '打开音轨混音器与音色设置'}
          className={`flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
            showMixer
              ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
              : 'border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">混音器</span>
        </button>

        {/* Shortcuts & Guide */}
        <button
          type="button"
          onClick={() => setShowShortcutsModal(true)}
          title="快捷键与使用说明"
          className="hidden h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100 sm:flex"
        >
          <Keyboard className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
