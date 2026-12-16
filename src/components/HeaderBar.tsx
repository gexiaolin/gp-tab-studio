import { useRef, useState } from 'react';
import {
  AudioWaveform,
  BarChart3,
  Cable,
  Code2,
  Eye,
  FolderOpen,
  Guitar,
  Keyboard,
  Languages,
  LayoutList,
  Moon,
  PanelLeft,
  Radio,
  SlidersHorizontal,
  Sun,
  Target,
  Wand2,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useI18n } from '@/i18n/useI18n';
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
  onToggleBackingHeader: () => void;
  ampActive?: boolean;
  midiConnected?: boolean;
}

export function HeaderBar({
  onImportFiles,
  onOpenNativeFiles,
  wakeLockSupported,
  wakeLockActive,
  onToggleWakeLock,
  onToggleBackingHeader,
  ampActive = false,
  midiConnected = false,
}: HeaderBarProps) {
  const { locale, t, toggleLocale } = useI18n();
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
  const showBackingPanel = useStudioStore((s) => s.showBackingPanel);
  const backingLoaded = useStudioStore((s) => s.backingTrack.loaded);
  const backingEnabled = useStudioStore((s) => s.backingTrack.enabled);
  const showWaitModePanel = useStudioStore((s) => s.showWaitModePanel);
  const showTunerModal = useStudioStore((s) => s.showTunerModal);
  const showPedalboardModal = useStudioStore((s) => s.showPedalboardModal);
  const showMidiModal = useStudioStore((s) => s.showMidiModal);
  const zoom = useStudioStore((s) => s.zoom);
  const layoutMode = useStudioStore((s) => s.layoutMode);
  const notationProfile = useStudioStore((s) => s.notationProfile);
  const paperTheme = useStudioStore((s) => s.paperTheme);

  const toggleLibrary = useStudioStore((s) => s.toggleLibrary);
  const toggleMixer = useStudioStore((s) => s.toggleMixer);
  const toggleFretboard = useStudioStore((s) => s.toggleFretboard);
  const toggleWaitModePanel = useStudioStore((s) => s.toggleWaitModePanel);
  const setZoom = useStudioStore((s) => s.setZoom);
  const setLayoutMode = useStudioStore((s) => s.setLayoutMode);
  const setNotationProfile = useStudioStore((s) => s.setNotationProfile);
  const setPaperTheme = useStudioStore((s) => s.setPaperTheme);
  const setShowAlphaTexModal = useStudioStore((s) => s.setShowAlphaTexModal);
  const setShowShortcutsModal = useStudioStore((s) => s.setShowShortcutsModal);
  const setShowTunerModal = useStudioStore((s) => s.setShowTunerModal);
  const setShowTranscribeModal = useStudioStore((s) => s.setShowTranscribeModal);
  const setShowStatsModal = useStudioStore((s) => s.setShowStatsModal);
  const setShowPedalboardModal = useStudioStore((s) => s.setShowPedalboardModal);
  const setShowMidiModal = useStudioStore((s) => s.setShowMidiModal);

  return (
    <header className="relative z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-[#121621]/95 px-3 backdrop-blur-md">
      {/* Left: Brand & Library Toggle */}
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={toggleLibrary}
          title={showLibrary ? t.libraryToggleHide : t.libraryToggleShow}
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
          <div className="hidden leading-tight xl:block">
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
            <p className="text-[11px] text-zinc-400">{t.appTagline}</p>
          </div>
        </div>
      </div>

      {/* Center: Active Score Metadata */}
      <div className="flex min-w-0 flex-1 flex-col items-center justify-center overflow-hidden px-1 text-center">
        <div className="flex max-w-full items-center gap-2">
          <h1 className="truncate text-sm font-semibold text-zinc-100 sm:text-base">
            {scoreTitle || activeTab.title}
          </h1>
          <span className="hidden shrink-0 rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] uppercase text-zinc-400 sm:inline-block">
            .{activeTab.format}
          </span>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-zinc-400">
          <span className="truncate">{scoreArtist || activeTab.artist || t.unknownArtist}</span>
          <span className="text-zinc-600">•</span>
          <span className="shrink-0 font-mono text-amber-400/90">♩= {scoreTempo} BPM</span>
        </div>
      </div>

      {/* Right: Studio Actions */}
      <div className="flex shrink-0 items-center gap-1 lg:gap-1.5">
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
          title={t.importTab}
          className="flex h-9 items-center gap-1.5 rounded-lg bg-amber-500 px-2.5 text-xs font-semibold text-zinc-950 shadow-sm shadow-amber-500/20 transition hover:bg-amber-400 lg:px-3"
        >
          <FolderOpen className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">{t.importTab}</span>
        </button>

        {/* Guitar Amp & BPM-Synced Pedalboard Button (v1.0) */}
        <button
          type="button"
          onClick={() => setShowPedalboardModal(true)}
          title={t.pedalboardTooltip}
          className={`relative flex h-9 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition xl:px-2.5 ${
            showPedalboardModal || ampActive
              ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
              : 'border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10'
          }`}
        >
          <Zap className="h-3.5 w-3.5 text-amber-400" />
          <span className="hidden xl:inline">{t.pedalboard}</span>
          {ampActive && (
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399]" />
          )}
        </button>

        {/* Web MIDI Footswitch & Pedal Controller Button (v1.0) */}
        <button
          type="button"
          onClick={() => setShowMidiModal(true)}
          title={t.midiControlTooltip}
          className={`relative flex h-9 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition xl:px-2.5 ${
            showMidiModal || midiConnected
              ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
              : 'border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10'
          }`}
        >
          <Cable className="h-3.5 w-3.5 text-sky-400" />
          <span className="hidden xl:inline">{t.midiControl}</span>
          {midiConnected && (
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399]" />
          )}
        </button>

        {/* Interactive Wait Mode Button */}
        <button
          type="button"
          onClick={toggleWaitModePanel}
          title={t.waitModeTooltip}
          className={`flex h-9 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition 2xl:px-2.5 ${
            showWaitModePanel
              ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
              : 'border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10'
          }`}
        >
          <Target className="h-3.5 w-3.5 text-emerald-400" />
          <span className="hidden 2xl:inline">{t.waitMode}</span>
        </button>

        {/* Backing Track Sync Button (clicking while open closes panel & turns off backing) */}
        <button
          type="button"
          onClick={onToggleBackingHeader}
          title={
            showBackingPanel && backingLoaded && backingEnabled
              ? t.backingClickToTurnOff
              : t.backingTrackTooltip
          }
          className={`relative flex h-9 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition xl:px-2.5 ${
            showBackingPanel || (backingLoaded && backingEnabled)
              ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
              : 'border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10'
          }`}
        >
          <AudioWaveform className="h-3.5 w-3.5 text-sky-400" />
          <span className="hidden xl:inline">{t.backingTrack}</span>
          {backingLoaded && backingEnabled && (
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399]" />
          )}
        </button>

        {/* Smart Score-Aware Tuner Button */}
        <button
          type="button"
          onClick={() => setShowTunerModal(true)}
          title={t.tunerTooltip}
          className={`flex h-9 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition xl:px-2.5 ${
            showTunerModal
              ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
              : 'border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10'
          }`}
        >
          <Radio className="h-3.5 w-3.5 text-emerald-400" />
          <span className="hidden xl:inline">{t.tuner}</span>
        </button>

        {/* Audio/MIDI Transcribe & DP Solver Button */}
        <button
          type="button"
          onClick={() => setShowTranscribeModal(true)}
          title={t.transcribeTooltip}
          className="flex h-9 items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2 text-xs font-medium text-zinc-200 transition hover:bg-white/10 2xl:px-2.5"
        >
          <Wand2 className="h-3.5 w-3.5 text-amber-400" />
          <span className="hidden 2xl:inline">{t.transcribe}</span>
        </button>

        <button
          type="button"
          onClick={() => setShowAlphaTexModal(true)}
          title={t.alphaTexTooltip}
          className="flex h-9 items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2 text-xs font-medium text-zinc-200 transition hover:bg-white/10 2xl:px-2.5"
        >
          <Code2 className="h-3.5 w-3.5 text-sky-400" />
          <span className="hidden 2xl:inline">AlphaTex</span>
        </button>

        {/* Practice Heatmap & Stats Button */}
        <button
          type="button"
          onClick={() => setShowStatsModal(true)}
          title={t.practiceStatsTooltip}
          className="hidden h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-zinc-300 transition hover:bg-white/10 hover:text-emerald-300 lg:flex"
        >
          <BarChart3 className="h-4 w-4 text-emerald-400" />
        </button>

        {/* Display Settings Popover */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowViewMenu((v) => !v)}
            title={t.viewTooltip}
            className={`flex h-9 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition 2xl:px-2.5 ${
              showViewMenu
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                : 'border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10'
            }`}
          >
            <LayoutList className="h-3.5 w-3.5" />
            <span className="hidden 2xl:inline">{t.view}</span>
          </button>

          {showViewMenu && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setShowViewMenu(false)} />
              <div className="absolute right-0 z-50 mt-2 w-72 rounded-xl border border-white/15 bg-[#161b28] p-3.5 shadow-2xl shadow-black/60">
                <div className="mb-3 text-xs font-semibold text-zinc-200">
                  {t.viewSettingsTitle}
                </div>

                {/* Zoom */}
                <div className="mb-3">
                  <div className="mb-1.5 flex items-center justify-between text-xs text-zinc-400">
                    <span>{t.zoomScale}</span>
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
                  <div className="mb-1.5 text-xs text-zinc-400">{t.layoutMode}</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'page', label: t.layoutPage },
                        { id: 'horizontal', label: t.layoutHorizontal },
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
                  <div className="mb-1.5 text-xs text-zinc-400">{t.notationProfile}</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'default', label: t.profileBoth },
                        { id: 'tab', label: t.profileTab },
                        { id: 'score', label: t.profileScore },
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
                  <div className="mb-1.5 text-xs text-zinc-400">{t.scoreTheme}</div>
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
                      {t.themePaper}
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
                      {t.themeDark}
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
          title={showFretboard ? t.fretboardToggleHide : t.fretboardToggleShow}
          className={`flex h-9 w-9 items-center justify-center rounded-lg border transition ${
            showFretboard
              ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
              : 'border-white/10 bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100'
          }`}
        >
          <Guitar className="h-4 w-4" />
        </button>

        {/* Screen Wake Lock Toggle */}
        {wakeLockSupported && (
          <button
            type="button"
            onClick={onToggleWakeLock}
            title={wakeLockActive ? t.wakeLockOn : t.wakeLockOff}
            className={`hidden h-9 w-9 items-center justify-center rounded-lg border transition xl:flex ${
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
          title={showMixer ? t.mixerTooltipClose : t.mixerTooltipOpen}
          className={`flex h-9 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition xl:px-2.5 ${
            showMixer
              ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
              : 'border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">{t.mixer}</span>
        </button>

        {/* Bilingual Locale Switcher (中文 / EN) */}
        <button
          type="button"
          onClick={toggleLocale}
          title={t.langSwitchTooltip}
          className="hidden h-9 items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 font-mono text-[11px] font-semibold text-zinc-300 transition hover:bg-white/10 hover:text-zinc-100 sm:flex"
        >
          <Languages className="h-3.5 w-3.5 text-zinc-400" />
          <span>{locale === 'zh' ? 'EN' : '中'}</span>
        </button>

        {/* Shortcuts & Guide */}
        <button
          type="button"
          onClick={() => setShowShortcutsModal(true)}
          title={t.shortcutsTooltip}
          className="hidden h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100 lg:flex"
        >
          <Keyboard className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
