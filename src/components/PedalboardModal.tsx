import { useRef } from 'react';
import {
  AudioLines,
  Flame,
  Mic,
  MicOff,
  Play,
  Power,
  Shield,
  Speaker,
  Square,
  Upload,
  Waves,
  X,
  Zap,
} from 'lucide-react';
import {
  TONE_PRESETS,
  computeSyncedDelaySec,
  type AmpChannel,
  type CabPresetId,
  type DelaySubdivision,
} from '@/audio/guitarAmpEngine';
import type { GuitarAmpController } from '@/hooks/useGuitarAmp';
import { useI18n } from '@/i18n/useI18n';
import { useStudioStore } from '@/store/useStudioStore';

interface PedalboardModalProps {
  amp: GuitarAmpController;
}

export function PedalboardModal({ amp }: PedalboardModalProps) {
  const { locale } = useI18n();
  const isZh = locale === 'zh';
  const irInputRef = useRef<HTMLInputElement>(null);

  const open = useStudioStore((s) => s.showPedalboardModal);
  const setOpen = useStudioStore((s) => s.setShowPedalboardModal);
  const scoreTempo = useStudioStore((s) => s.scoreTempo);
  const playbackSpeed = useStudioStore((s) => s.playbackSpeed);

  if (!open) return null;

  const { config, effectiveBpm } = amp;
  const activeDelayMs = config.delaySyncBpm
    ? Math.round(computeSyncedDelaySec(effectiveBpm, config.delaySubdivision) * 1000)
    : config.delayManualMs;

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#121621] shadow-2xl">
        {/* Rack Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#0e121b] px-5 py-3.5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Zap className="h-4 w-4 text-amber-400" />
              <h2 className="text-sm font-bold text-zinc-100">
                {isZh
                  ? '电吉他箱头 & 单块效果器踏板链 (BPM 联动)'
                  : 'Guitar Amp Simulator & BPM-Synced Pedalboard'}
              </h2>
              <span className="rounded-full border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-300">
                ♩= {effectiveBpm} BPM ({Math.round(playbackSpeed * 100)}%)
              </span>
              {amp.dspEngine === 'rust-wasm' && (
                <span
                  title="Rust WASM AudioWorklet: Hysteresis Noise Gate + 2x Oversampled Tube Preamp + Synthetic IRs"
                  className="inline-flex items-center gap-1 rounded-full border border-orange-500/40 bg-orange-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-orange-300"
                >
                  ⚡ Rust WASM
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              {isZh
                ? '关闭窗口看谱时箱头监听保持后台运行 · 音色参数自动记忆，改变倍速时 Delay 拍速自动跟随'
                : 'Keeps running while you read tabs · Tone auto-saved; Delay locks to score tempo × speed'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Live Output Meter */}
            <div className="hidden items-center gap-1.5 rounded-lg border border-white/10 bg-[#171c29] px-2.5 py-1.5 sm:flex">
              <span className="font-mono text-[10px] text-zinc-400">OUT</span>
              <div className="h-2 w-20 overflow-hidden rounded-full bg-white/10">
                <div
                  className={`h-full rounded-full transition-all duration-75 ${
                    amp.outputLevel > 0.85
                      ? 'bg-rose-400'
                      : amp.outputLevel > 0.55
                        ? 'bg-amber-400'
                        : 'bg-emerald-400'
                  }`}
                  style={{ width: `${Math.round(amp.outputLevel * 100)}%` }}
                />
              </div>
            </div>

            {/* Built-in Clean Guitar DI Test Riff */}
            <button
              type="button"
              onClick={() => void amp.toggleTestRiff()}
              className={`flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition ${
                amp.testRiffActive
                  ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                  : 'border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10'
              }`}
            >
              {amp.testRiffActive ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" />
                  {isZh ? '停止试听 Riff' : 'Stop Test Riff'}
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current text-amber-400" />
                  {isZh ? '试听干声吉他 Riff' : 'Audition DI Riff'}
                </>
              )}
            </button>

            {/* Live Guitar Interface Monitoring */}
            <button
              type="button"
              onClick={() => void amp.toggleLiveInput()}
              className={`flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition ${
                amp.liveInputActive
                  ? 'border border-rose-500/40 bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                  : 'bg-emerald-500 text-zinc-950 shadow-sm shadow-emerald-500/25 hover:bg-emerald-400'
              }`}
            >
              {amp.liveInputActive ? (
                <>
                  <MicOff className="h-3.5 w-3.5" />
                  {isZh ? '关闭声卡监听' : 'Stop Live Input'}
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5" />
                  {isZh ? '开启吉他声卡监听' : 'Live Guitar Input'}
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Tone Presets + Hysteresis Noise Gate Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#10141f] px-5 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] font-medium text-zinc-500">
              {isZh ? '音色预设:' : 'Presets:'}
            </span>
            {TONE_PRESETS.map((preset) => {
              const isSelected = amp.activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => amp.applyPreset(preset.id, preset.config)}
                  className={`rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                    isSelected
                      ? 'border-amber-400/70 bg-amber-500/20 text-amber-200 shadow-sm shadow-amber-500/15'
                      : 'border-white/10 bg-white/[0.04] text-zinc-300 hover:border-amber-500/50 hover:bg-amber-500/15 hover:text-amber-200'
                  }`}
                >
                  {isZh ? preset.nameZh : preset.nameEn}
                </button>
              );
            })}
            {amp.activePresetId === null && (
              <span className="rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-0.5 font-mono text-[10px] text-zinc-400">
                {isZh ? '自定义' : 'Custom'}
              </span>
            )}
          </div>

          {/* Input Hysteresis Noise Gate Control */}
          <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#0b0f18] px-2.5 py-1 text-[11px]">
            <button
              type="button"
              onClick={() => amp.updateConfig({ gateEnabled: !config.gateEnabled })}
              title={
                isZh
                  ? '滞回降噪门：自动消除高增益通道的底噪与单线圈电流声'
                  : 'Hysteresis Noise Gate: silences high-gain hiss & single-coil hum'
              }
              className={`flex items-center gap-1 font-semibold transition ${
                config.gateEnabled ? 'text-emerald-300' : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              <Shield className="h-3.5 w-3.5" />
              <span>{isZh ? '降噪门' : 'Gate'}</span>
              {config.gateEnabled && (amp.liveInputActive || amp.testRiffActive) && (
                <span
                  className={`ml-0.5 h-1.5 w-1.5 rounded-full transition ${
                    amp.gateOpen
                      ? 'bg-emerald-400 shadow-[0_0_6px_#34d399]'
                      : 'bg-amber-500/50'
                  }`}
                />
              )}
            </button>
            <input
              type="range"
              aria-label={isZh ? '降噪门阈值 (dB)' : 'Noise gate threshold (dB)'}
              min={-70}
              max={-18}
              step={1}
              disabled={!config.gateEnabled}
              value={config.gateThresholdDb}
              onChange={(e) => amp.updateConfig({ gateThresholdDb: Number(e.target.value) })}
              className="studio-slider w-20 disabled:opacity-40"
            />
            <span className="w-10 text-right font-mono text-[10px] text-zinc-400">
              {config.gateThresholdDb}dB
            </span>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {amp.error && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
              {amp.error}
            </div>
          )}

          {/* Pedalboard Signal Chain Grid (5 Modular Units) */}
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-5">
            {/* 1. TUBE OVERDRIVE STOMPBOX */}
            <div
              className={`flex flex-col justify-between rounded-2xl border p-3.5 transition ${
                config.overdriveEnabled
                  ? 'border-emerald-500/50 bg-gradient-to-b from-emerald-950/60 to-[#0e1514] shadow-lg shadow-emerald-950/40'
                  : 'border-white/10 bg-[#0d1018]/80 opacity-75'
              }`}
            >
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <div className="text-[10px] font-bold tracking-widest text-emerald-400 uppercase">
                      01 · STOMP
                    </div>
                    <div className="text-sm font-bold text-zinc-100">Tube Drive</div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      amp.updateConfig({ overdriveEnabled: !config.overdriveEnabled })
                    }
                    title="Toggle Overdrive"
                    className={`flex h-7 w-7 items-center justify-center rounded-full border transition ${
                      config.overdriveEnabled
                        ? 'border-emerald-400 bg-emerald-400 text-zinc-950 shadow-[0_0_12px_#34d399]'
                        : 'border-white/15 bg-white/5 text-zinc-500'
                    }`}
                  >
                    <Power className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="space-y-3 text-xs">
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-zinc-400">
                      <span>Drive</span>
                      <span className="font-mono text-emerald-300">
                        {Math.round(config.overdriveDrive * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={config.overdriveDrive}
                      onChange={(e) =>
                        amp.updateConfig({ overdriveDrive: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-zinc-400">
                      <span>Tone</span>
                      <span className="font-mono text-emerald-300">
                        {Math.round(config.overdriveTone * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={config.overdriveTone}
                      onChange={(e) =>
                        amp.updateConfig({ overdriveTone: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                </div>
              </div>

              <div className="mt-4 border-t border-white/10 pt-2 text-center font-mono text-[10px] text-zinc-500">
                720Hz Mid-Boost · 2x OS
              </div>
            </div>

            {/* 2. AMP HEAD (Clean / Crunch / Lead + 3-Band EQ) */}
            <div
              className={`flex flex-col justify-between rounded-2xl border p-3.5 transition ${
                config.ampEnabled
                  ? 'border-amber-500/50 bg-gradient-to-b from-[#231a12] to-[#111219] shadow-lg shadow-amber-950/30'
                  : 'border-white/10 bg-[#0d1018]/80 opacity-75'
              }`}
            >
              <div>
                <div className="mb-2.5 flex items-center justify-between">
                  <div>
                    <div className="flex items-center gap-1 text-[10px] font-bold tracking-widest text-amber-400 uppercase">
                      <Flame className="h-3 w-3" />
                      02 · AMP HEAD
                    </div>
                    <div className="text-sm font-bold text-zinc-100">Tube Amp</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => amp.updateConfig({ ampEnabled: !config.ampEnabled })}
                    title="Toggle Amp Head"
                    className={`flex h-7 w-7 items-center justify-center rounded-full border transition ${
                      config.ampEnabled
                        ? 'border-amber-400 bg-amber-400 text-zinc-950 shadow-[0_0_12px_#fbbf24]'
                        : 'border-white/15 bg-white/5 text-zinc-500'
                    }`}
                  >
                    <Power className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Channel Selector */}
                <div className="mb-2.5 grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'clean', label: 'Clean' },
                      { id: 'crunch', label: 'Crunch' },
                      { id: 'lead', label: 'Lead' },
                    ] as { id: AmpChannel; label: string }[]
                  ).map((ch) => (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => amp.updateConfig({ ampChannel: ch.id })}
                      className={`rounded-md border py-1 text-[10px] font-bold transition ${
                        config.ampChannel === ch.id
                          ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                          : 'border-white/10 bg-white/5 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {ch.label}
                    </button>
                  ))}
                </div>

                <div className="space-y-2 text-[11px]">
                  {(
                    [
                      {
                        key: 'ampGain',
                        label: 'Gain',
                        min: 0,
                        max: 1,
                        step: 0.02,
                        fmt: (v: number) => `${Math.round(v * 100)}%`,
                      },
                      {
                        key: 'ampBass',
                        label: 'Bass',
                        min: -12,
                        max: 12,
                        step: 1,
                        fmt: (v: number) => `${v > 0 ? '+' : ''}${v}dB`,
                      },
                      {
                        key: 'ampMid',
                        label: 'Mid',
                        min: -12,
                        max: 12,
                        step: 1,
                        fmt: (v: number) => `${v > 0 ? '+' : ''}${v}dB`,
                      },
                      {
                        key: 'ampTreble',
                        label: 'Treble',
                        min: -12,
                        max: 12,
                        step: 1,
                        fmt: (v: number) => `${v > 0 ? '+' : ''}${v}dB`,
                      },
                      {
                        key: 'ampMaster',
                        label: 'Master',
                        min: 0,
                        max: 1.5,
                        step: 0.05,
                        fmt: (v: number) => `${Math.round(v * 100)}%`,
                      },
                    ] as const
                  ).map((ctrl) => (
                    <div key={ctrl.key}>
                      <div className="flex justify-between text-zinc-400">
                        <span>{ctrl.label}</span>
                        <span className="font-mono text-amber-300">
                          {ctrl.fmt(config[ctrl.key])}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={ctrl.min}
                        max={ctrl.max}
                        step={ctrl.step}
                        value={config[ctrl.key]}
                        onChange={(e) => amp.updateConfig({ [ctrl.key]: Number(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* 3. CABINET IR CONVOLVER */}
            <div
              className={`flex flex-col justify-between rounded-2xl border p-3.5 transition ${
                config.cabEnabled
                  ? 'border-orange-500/45 bg-gradient-to-b from-[#1e1615] to-[#101219]'
                  : 'border-white/10 bg-[#0d1018]/80 opacity-75'
              }`}
            >
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <div className="flex items-center gap-1 text-[10px] font-bold tracking-widest text-orange-400 uppercase">
                      <Speaker className="h-3 w-3" />
                      03 · CAB IR
                    </div>
                    <div className="text-sm font-bold text-zinc-100">Cabinet Sim</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => amp.updateConfig({ cabEnabled: !config.cabEnabled })}
                    title="Toggle Cabinet IR"
                    className={`flex h-7 w-7 items-center justify-center rounded-full border transition ${
                      config.cabEnabled
                        ? 'border-orange-400 bg-orange-400 text-zinc-950 shadow-[0_0_12px_#fb923c]'
                        : 'border-white/15 bg-white/5 text-zinc-500'
                    }`}
                  >
                    <Power className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="space-y-1.5">
                  {(
                    [
                      { id: 'twin-1x12', label: '1×12 Open Twin' },
                      { id: 'vintage-4x12', label: '4×12 Vintage Rock' },
                      { id: 'metal-4x12', label: '4×12 Tight Metal' },
                    ] as { id: CabPresetId; label: string }[]
                  ).map((cab) => (
                    <button
                      key={cab.id}
                      type="button"
                      onClick={() => amp.updateConfig({ cabPreset: cab.id, cabEnabled: true })}
                      className={`w-full rounded-lg border px-2.5 py-1.5 text-left text-xs font-medium transition ${
                        config.cabPreset === cab.id
                          ? 'border-orange-400/60 bg-orange-500/20 text-orange-200'
                          : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {cab.label}
                    </button>
                  ))}

                  {config.customIrName && (
                    <button
                      type="button"
                      onClick={() => amp.updateConfig({ cabPreset: 'custom', cabEnabled: true })}
                      title={config.customIrName}
                      className={`w-full truncate rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-medium transition ${
                        config.cabPreset === 'custom'
                          ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200'
                          : 'border-white/10 bg-white/5 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      IR: {config.customIrName}
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-3">
                <input
                  ref={irInputRef}
                  type="file"
                  accept=".wav,audio/wav"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      void amp.importCustomIr(file);
                      e.target.value = '';
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={() => irInputRef.current?.click()}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-white/20 bg-white/[0.03] px-2.5 py-2 text-[11px] font-medium text-zinc-300 transition hover:border-orange-400/60 hover:text-orange-200"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {isZh ? '导入自定义 .wav IR' : 'Load .wav Cab IR'}
                </button>
              </div>
            </div>

            {/* 4. BPM-SYNCED STEREO DELAY */}
            <div
              className={`flex flex-col justify-between rounded-2xl border p-3.5 transition ${
                config.delayEnabled
                  ? 'border-sky-500/50 bg-gradient-to-b from-sky-950/60 to-[#0e121c] shadow-lg shadow-sky-950/40'
                  : 'border-white/10 bg-[#0d1018]/80 opacity-75'
              }`}
            >
              <div>
                <div className="mb-2.5 flex items-center justify-between">
                  <div>
                    <div className="flex items-center gap-1 text-[10px] font-bold tracking-widest text-sky-400 uppercase">
                      <AudioLines className="h-3 w-3" />
                      04 · DELAY
                    </div>
                    <div className="text-sm font-bold text-zinc-100">BPM Delay</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => amp.updateConfig({ delayEnabled: !config.delayEnabled })}
                    title="Toggle Delay"
                    className={`flex h-7 w-7 items-center justify-center rounded-full border transition ${
                      config.delayEnabled
                        ? 'border-sky-400 bg-sky-400 text-zinc-950 shadow-[0_0_12px_#38bdf8]'
                        : 'border-white/15 bg-white/5 text-zinc-500'
                    }`}
                  >
                    <Power className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* BPM Sync Toggle & Live ms Readout */}
                <div className="mb-2 flex items-center justify-between rounded-lg border border-sky-500/30 bg-sky-500/10 px-2 py-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => amp.updateConfig({ delaySyncBpm: !config.delaySyncBpm })}
                    className={`font-semibold ${
                      config.delaySyncBpm ? 'text-sky-300' : 'text-zinc-400'
                    }`}
                  >
                    {config.delaySyncBpm ? '🔒 BPM Sync' : 'Manual ms'}
                  </button>
                  <span className="font-mono font-bold text-amber-300">{activeDelayMs} ms</span>
                </div>

                {config.delaySyncBpm ? (
                  <div className="mb-2.5 grid grid-cols-4 gap-1">
                    {(['1/4', '1/8d', '1/8', '1/16'] as DelaySubdivision[]).map((sub) => (
                      <button
                        key={sub}
                        type="button"
                        onClick={() => amp.updateConfig({ delaySubdivision: sub })}
                        className={`rounded border py-1 font-mono text-[10px] font-semibold transition ${
                          config.delaySubdivision === sub
                            ? 'border-sky-400 bg-sky-500/25 text-sky-200'
                            : 'border-white/10 bg-white/5 text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {sub.toUpperCase()}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="mb-2.5">
                    <input
                      type="range"
                      min={60}
                      max={1000}
                      step={10}
                      value={config.delayManualMs}
                      onChange={(e) =>
                        amp.updateConfig({ delayManualMs: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                )}

                <div className="space-y-2 text-[11px]">
                  <div>
                    <div className="flex justify-between text-zinc-400">
                      <span>Feedback</span>
                      <span className="font-mono text-sky-300">
                        {Math.round(config.delayFeedback * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={0.85}
                      step={0.02}
                      value={config.delayFeedback}
                      onChange={(e) =>
                        amp.updateConfig({ delayFeedback: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-zinc-400">
                      <span>Mix</span>
                      <span className="font-mono text-sky-300">
                        {Math.round(config.delayMix * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={0.85}
                      step={0.02}
                      value={config.delayMix}
                      onChange={(e) => amp.updateConfig({ delayMix: Number(e.target.value) })}
                      className="studio-slider w-full"
                    />
                  </div>
                </div>
              </div>

              <div className="mt-3 border-t border-white/10 pt-2 text-center font-mono text-[10px] text-zinc-500">
                Score {scoreTempo} × {Math.round(playbackSpeed * 100)}%
              </div>
            </div>

            {/* 5. STUDIO HALL REVERB */}
            <div
              className={`flex flex-col justify-between rounded-2xl border p-3.5 transition ${
                config.reverbEnabled
                  ? 'border-violet-500/50 bg-gradient-to-b from-violet-950/60 to-[#11101c] shadow-lg shadow-violet-950/40'
                  : 'border-white/10 bg-[#0d1018]/80 opacity-75'
              }`}
            >
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <div className="flex items-center gap-1 text-[10px] font-bold tracking-widest text-violet-400 uppercase">
                      <Waves className="h-3 w-3" />
                      05 · REVERB
                    </div>
                    <div className="text-sm font-bold text-zinc-100">Studio Hall</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => amp.updateConfig({ reverbEnabled: !config.reverbEnabled })}
                    title="Toggle Reverb"
                    className={`flex h-7 w-7 items-center justify-center rounded-full border transition ${
                      config.reverbEnabled
                        ? 'border-violet-400 bg-violet-400 text-zinc-950 shadow-[0_0_12px_#a78bfa]'
                        : 'border-white/15 bg-white/5 text-zinc-500'
                    }`}
                  >
                    <Power className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="space-y-3 text-xs">
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-zinc-400">
                      <span>Mix</span>
                      <span className="font-mono text-violet-300">
                        {Math.round(config.reverbMix * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={0.85}
                      step={0.02}
                      value={config.reverbMix}
                      onChange={(e) => amp.updateConfig({ reverbMix: Number(e.target.value) })}
                      className="studio-slider w-full"
                    />
                  </div>
                </div>
              </div>

              <div className="mt-4 border-t border-white/10 pt-2 text-center font-mono text-[10px] text-zinc-500">
                1.9s Stereo Hall · Rust IR
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
