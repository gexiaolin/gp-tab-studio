import { useState } from 'react';
import {
  Gauge,
  Hourglass,
  Loader2,
  Pause,
  Play,
  Repeat,
  Square,
  Timer,
  TrendingUp,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useI18n } from '@/i18n/useI18n';
import { useStudioStore } from '@/store/useStudioStore';
import { formatTimeMs } from '@/utils/music';

interface PlayerTransportBarProps {
  onPlayPause: () => void;
  onStop: () => void;
  onSeekTime: (timeMs: number) => void;
}

const SPEED_PRESETS = [0.5, 0.65, 0.75, 0.85, 1.0, 1.15, 1.25, 1.5];

export function PlayerTransportBar({
  onPlayPause,
  onStop,
  onSeekTime,
}: PlayerTransportBarProps) {
  const { t } = useI18n();
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [showTrainerMenu, setShowTrainerMenu] = useState(false);
  const [scrubTimeMs, setScrubTimeMs] = useState<number | null>(null);

  const playerReady = useStudioStore((s) => s.playerReady);
  const soundFontProgress = useStudioStore((s) => s.soundFontProgress);
  const isPlaying = useStudioStore((s) => s.isPlaying);
  const currentTimeMs = useStudioStore((s) => s.currentTimeMs);
  const endTimeMs = useStudioStore((s) => s.endTimeMs);
  const currentBarIndex = useStudioStore((s) => s.currentBarIndex);
  const totalBars = useStudioStore((s) => s.totalBars);
  const playbackSpeed = useStudioStore((s) => s.playbackSpeed);
  const masterVolume = useStudioStore((s) => s.masterVolume);
  const metronomeVolume = useStudioStore((s) => s.metronomeVolume);
  const countInVolume = useStudioStore((s) => s.countInVolume);
  const isLooping = useStudioStore((s) => s.isLooping);
  const speedTrainer = useStudioStore((s) => s.speedTrainer);

  const setPlaybackSpeed = useStudioStore((s) => s.setPlaybackSpeed);
  const setMasterVolume = useStudioStore((s) => s.setMasterVolume);
  const setMetronomeVolume = useStudioStore((s) => s.setMetronomeVolume);
  const setCountInVolume = useStudioStore((s) => s.setCountInVolume);
  const setIsLooping = useStudioStore((s) => s.setIsLooping);
  const updateSpeedTrainer = useStudioStore((s) => s.updateSpeedTrainer);

  const toggleTrainer = () => {
    const nextEnabled = !speedTrainer.enabled;
    updateSpeedTrainer({ enabled: nextEnabled, completedLoopsInStep: 0 });
    if (nextEnabled) {
      setIsLooping(true);
      setPlaybackSpeed(speedTrainer.startSpeed);
    }
  };

  return (
    <footer className="relative z-30 shrink-0 border-t border-white/10 bg-[#121621]/95 px-4 py-2.5 backdrop-blur-md select-none">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3">
        {/* Left: Transport Controls */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!playerReady}
            onClick={onPlayPause}
            title={isPlaying ? t.pause : t.play}
            className={`flex h-10 w-10 items-center justify-center rounded-full font-semibold transition ${
              playerReady
                ? 'bg-gradient-to-br from-amber-400 to-orange-500 text-zinc-950 shadow-md shadow-amber-500/25 hover:brightness-110 active:scale-95'
                : 'cursor-not-allowed bg-white/10 text-zinc-500'
            }`}
          >
            {!playerReady ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            )}
          </button>

          <button
            type="button"
            disabled={!playerReady}
            onClick={onStop}
            title={t.stop}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-zinc-300 transition hover:bg-white/10 hover:text-zinc-100 disabled:opacity-40"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
          </button>

          {/* Bar Counter */}
          <div className="hidden rounded-lg border border-white/10 bg-[#181d2b] px-2.5 py-1.5 font-mono text-xs text-zinc-300 md:block">
            <span className="text-zinc-500">Bar </span>
            <span className="font-semibold text-amber-400">
              {totalBars > 0 ? currentBarIndex + 1 : 0}
            </span>
            <span className="text-zinc-500"> / {totalBars}</span>
          </div>
        </div>

        {/* Center: Timeline Scrubber */}
        <div className="flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden">
          {!playerReady ? (
            <div className="flex min-w-0 flex-1 items-center gap-2 text-xs text-zinc-400">
              <span className="truncate">{t.initializingSynth}</span>
              <span className="shrink-0 font-mono text-amber-400">
                {Math.round(soundFontProgress * 100)}%
              </span>
            </div>
          ) : (
            <>
              <span className="w-11 shrink-0 text-right font-mono text-xs text-zinc-400">
                {formatTimeMs(scrubTimeMs ?? currentTimeMs)}
              </span>
              <input
                type="range"
                aria-label="Playback position"
                min={0}
                max={Math.max(1, endTimeMs)}
                value={Math.min(scrubTimeMs ?? currentTimeMs, Math.max(1, endTimeMs))}
                onPointerDown={() => setScrubTimeMs(currentTimeMs)}
                onChange={(e) => {
                  const nextMs = Number(e.target.value);
                  setScrubTimeMs(nextMs);
                }}
                onPointerUp={(e) => {
                  const targetMs = Number(e.currentTarget.value);
                  setScrubTimeMs(null);
                  onSeekTime(targetMs);
                }}
                onKeyUp={(e) => {
                  if (scrubTimeMs !== null) {
                    const targetMs = Number(e.currentTarget.value);
                    setScrubTimeMs(null);
                    onSeekTime(targetMs);
                  }
                }}
                onBlur={() => {
                  if (scrubTimeMs !== null) {
                    onSeekTime(scrubTimeMs);
                    setScrubTimeMs(null);
                  }
                }}
                className="studio-slider min-w-0 flex-1"
              />
              <span className="w-11 shrink-0 font-mono text-xs text-zinc-500">
                {formatTimeMs(endTimeMs)}
              </span>
            </>
          )}
        </div>

        {/* Right: Practice Controls */}
        <div className="flex items-center gap-1.5">
          {/* Speed Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowSpeedMenu((v) => !v);
                setShowTrainerMenu(false);
              }}
              title={t.speedTooltip}
              className={`flex h-9 items-center gap-1.5 rounded-lg border px-2.5 font-mono text-xs font-medium transition ${
                playbackSpeed !== 1.0
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                  : 'border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10'
              }`}
            >
              <Gauge className="h-3.5 w-3.5" />
              <span>{Math.round(playbackSpeed * 100)}%</span>
            </button>

            {showSpeedMenu && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowSpeedMenu(false)} />
                <div className="absolute right-0 bottom-12 z-50 w-64 rounded-xl border border-white/15 bg-[#161b28] p-3.5 shadow-2xl shadow-black/60">
                  <div className="mb-2 flex items-center justify-between text-xs">
                    <span className="font-semibold text-zinc-200">{t.speedTitle}</span>
                    <span className="font-mono text-amber-400">
                      {Math.round(playbackSpeed * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.25}
                    max={2.0}
                    step={0.05}
                    value={playbackSpeed}
                    onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
                    className="studio-slider mb-3 w-full"
                  />
                  <div className="grid grid-cols-4 gap-1.5">
                    {SPEED_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setPlaybackSpeed(preset)}
                        className={`rounded-md border py-1 font-mono text-[11px] transition ${
                          Math.abs(playbackSpeed - preset) < 0.01
                            ? 'border-amber-500/50 bg-amber-500/20 text-amber-300'
                            : 'border-white/10 bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
                        }`}
                      >
                        {Math.round(preset * 100)}%
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Progressive Speed-Up Trainer Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowTrainerMenu((v) => !v);
                setShowSpeedMenu(false);
              }}
              title={t.speedTrainerTitle}
              className={`flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
                speedTrainer.enabled
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                  : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
              }`}
            >
              <TrendingUp className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">{t.speedTrainerBtn}</span>
              {speedTrainer.enabled && (
                <span className="rounded bg-emerald-500/25 px-1 font-mono text-[10px] font-bold text-emerald-200">
                  {speedTrainer.completedLoopsInStep}/{speedTrainer.loopsPerStep}
                </span>
              )}
            </button>

            {showTrainerMenu && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowTrainerMenu(false)} />
                <div className="absolute right-0 bottom-12 z-50 w-72 rounded-xl border border-white/15 bg-[#161b28] p-4 shadow-2xl shadow-black/60">
                  <div className="mb-3 flex items-center justify-between">
                    <div>
                      <div className="text-xs font-semibold text-zinc-100">
                        {t.speedTrainerTitle}
                      </div>
                      <div className="text-[11px] text-zinc-400">{t.speedTrainerDesc}</div>
                    </div>
                    <button
                      type="button"
                      onClick={toggleTrainer}
                      className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                        speedTrainer.enabled
                          ? 'bg-emerald-500 text-zinc-950'
                          : 'bg-white/10 text-zinc-300 hover:bg-white/20'
                      }`}
                    >
                      {speedTrainer.enabled ? t.trainerOn : t.trainerOff}
                    </button>
                  </div>

                  <div className="space-y-3 text-xs">
                    <div>
                      <div className="mb-1 flex justify-between text-zinc-400">
                        <span>{t.startSpeed}</span>
                        <span className="font-mono text-amber-400">
                          {Math.round(speedTrainer.startSpeed * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.3}
                        max={1.2}
                        step={0.05}
                        value={speedTrainer.startSpeed}
                        onChange={(e) => {
                          const start = Number(e.target.value);
                          updateSpeedTrainer({
                            startSpeed: start,
                            targetSpeed: Math.max(start, speedTrainer.targetSpeed),
                          });
                        }}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div>
                      <div className="mb-1 flex justify-between text-zinc-400">
                        <span>{t.targetSpeed}</span>
                        <span className="font-mono text-emerald-400">
                          {Math.round(speedTrainer.targetSpeed * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.5}
                        max={1.6}
                        step={0.05}
                        value={speedTrainer.targetSpeed}
                        onChange={(e) => {
                          const target = Number(e.target.value);
                          updateSpeedTrainer({
                            targetSpeed: target,
                            startSpeed: Math.min(target, speedTrainer.startSpeed),
                          });
                        }}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="mb-1 block text-[11px] text-zinc-400">
                          {t.stepPercent}
                        </span>
                        <select
                          value={speedTrainer.stepPercent}
                          onChange={(e) =>
                            updateSpeedTrainer({ stepPercent: Number(e.target.value) })
                          }
                          className="w-full rounded-lg border border-white/10 bg-[#10141f] px-2 py-1.5 text-xs text-zinc-200 outline-none"
                        >
                          {[2, 5, 10, 15].map((pct) => (
                            <option key={pct} value={pct}>
                              +{pct}%
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="block">
                        <span className="mb-1 block text-[11px] text-zinc-400">
                          {t.loopsPerStep}
                        </span>
                        <select
                          value={speedTrainer.loopsPerStep}
                          onChange={(e) =>
                            updateSpeedTrainer({ loopsPerStep: Number(e.target.value) })
                          }
                          className="w-full rounded-lg border border-white/10 bg-[#10141f] px-2 py-1.5 text-xs text-zinc-200 outline-none"
                        >
                          {[1, 2, 3, 4].map((cnt) => (
                            <option key={cnt} value={cnt}>
                              {cnt} {t.loopsUnit}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Loop Toggle */}
          <button
            type="button"
            onClick={() => setIsLooping(!isLooping)}
            title={t.loopTooltip}
            className={`flex h-9 w-9 items-center justify-center rounded-lg border transition ${
              isLooping
                ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                : 'border-white/10 bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
            }`}
          >
            <Repeat className="h-4 w-4" />
          </button>

          {/* Metronome Toggle */}
          <button
            type="button"
            onClick={() => setMetronomeVolume(metronomeVolume > 0 ? 0 : 1)}
            title={t.metronomeTooltip}
            className={`flex h-9 w-9 items-center justify-center rounded-lg border transition ${
              metronomeVolume > 0
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                : 'border-white/10 bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
            }`}
          >
            <Timer className="h-4 w-4" />
          </button>

          {/* Count-in Toggle */}
          <button
            type="button"
            onClick={() => setCountInVolume(countInVolume > 0 ? 0 : 1)}
            title={t.countInTooltip}
            className={`hidden h-9 w-9 items-center justify-center rounded-lg border transition sm:flex ${
              countInVolume > 0
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                : 'border-white/10 bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
            }`}
          >
            <Hourglass className="h-4 w-4" />
          </button>

          {/* Master Volume */}
          <div className="hidden items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 md:flex">
            <button
              type="button"
              onClick={() => setMasterVolume(masterVolume > 0 ? 0 : 0.9)}
              title={masterVolume > 0 ? t.muteTooltip : t.unmuteTooltip}
              className="text-zinc-400 transition hover:text-zinc-100"
            >
              {masterVolume === 0 ? (
                <VolumeX className="h-4 w-4 text-rose-400" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>
            <input
              type="range"
              aria-label="Master volume"
              min={0}
              max={1}
              step={0.05}
              value={masterVolume}
              onChange={(e) => setMasterVolume(Number(e.target.value))}
              className="studio-slider w-20"
            />
          </div>
        </div>
      </div>
    </footer>
  );
}
