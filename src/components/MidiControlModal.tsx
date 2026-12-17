import { useEffect } from 'react';
import { Cable, Play, Radio, RotateCcw, Trash2, X } from 'lucide-react';
import type { MidiActionId, MidiFootswitchState } from '@/hooks/useMidiFootswitch';
import { useI18n } from '@/i18n/useI18n';
import { useStudioStore } from '@/store/useStudioStore';

interface MidiControlModalProps {
  midi: MidiFootswitchState;
}

const ACTION_ROWS: { id: MidiActionId; labelZh: string; labelEn: string }[] = [
  { id: 'playPause', labelZh: '播放 / 暂停', labelEn: 'Play / Pause' },
  { id: 'stop', labelZh: '停止并回到开头', labelEn: 'Stop & Rewind' },
  { id: 'toggleLoop', labelZh: '开启 / 关闭循环', labelEn: 'Toggle Loop' },
  { id: 'speedDown', labelZh: '减速 -5%', labelEn: 'Speed -5%' },
  { id: 'speedUp', labelZh: '加速 +5%', labelEn: 'Speed +5%' },
  { id: 'toggleMetronome', labelZh: '节拍器开关', labelEn: 'Toggle Metronome' },
  { id: 'waitModeNext', labelZh: '等待模式 · 下一拍', labelEn: 'Wait Mode: Next Beat' },
  { id: 'togglePedalboard', labelZh: '打开 / 关闭箱头效果器', labelEn: 'Toggle Guitar Amp' },
];

export function MidiControlModal({ midi }: MidiControlModalProps) {
  const { locale } = useI18n();
  const isZh = locale === 'zh';

  const open = useStudioStore((s) => s.showMidiModal);
  const setOpen = useStudioStore((s) => s.setShowMidiModal);

  useEffect(() => {
    if (!open && midi.learningAction) {
      midi.cancelLearn();
    }
  }, [open, midi]);

  if (!open) return null;

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          midi.cancelLearn();
          setOpen(false);
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#141925] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <Cable className="h-4 w-4 text-sky-400" />
              <h2 className="text-sm font-semibold text-zinc-100">
                {isZh
                  ? 'Web MIDI 脚踏板 / 蓝牙踩钉映射中心'
                  : 'Web MIDI Footswitch & Pedal Controller'}
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              {isZh
                ? '双手不离指板 · 支持 M-VAVE Chocolate 等 USB/蓝牙 MIDI 踏板与一键 MIDI Learn'
                : 'Hands-free practice · Supports M-VAVE Chocolate & any USB/BLE MIDI pedal with MIDI Learn'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              midi.cancelLearn();
              setOpen(false);
            }}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Connection Status Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0d1018] px-4 py-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  midi.connected
                    ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]'
                    : 'bg-zinc-600'
                }`}
              />
              {midi.connected ? (
                midi.devices.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {midi.devices.map((dev) => (
                      <span
                        key={dev.id}
                        className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] text-emerald-200"
                      >
                        {dev.name}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="text-zinc-400">
                    {isZh
                      ? 'MIDI 已就绪，暂未检测到物理踏板（接入后自动热插拔识别）'
                      : 'MIDI ready — connect a USB/Bluetooth pedal to auto-detect'}
                  </span>
                )
              ) : (
                <span className="text-zinc-400">
                  {midi.supported
                    ? isZh
                      ? '点击右侧按钮授权并连接本机 MIDI 设备'
                      : 'Click Connect MIDI to authorize & listen for pedals'
                    : isZh
                      ? '当前浏览器不支持 Web MIDI API（推荐 Chrome / Edge，下方仍可点测试按钮体验）'
                      : 'Web MIDI API unavailable in this browser (use Chrome/Edge; virtual tests work below)'}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {midi.supported && !midi.connected && (
                <button
                  type="button"
                  onClick={() => void midi.connectMidi()}
                  className="flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-sky-400"
                >
                  <Radio className="h-3.5 w-3.5" />
                  {isZh ? '连接 MIDI' : 'Connect MIDI'}
                </button>
              )}
              <button
                type="button"
                onClick={midi.resetDefaults}
                title={isZh ? '恢复 M-VAVE Chocolate 默认映射' : 'Reset to M-VAVE Chocolate preset'}
                className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-white/10"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{isZh ? '默认预设' : 'Preset'}</span>
              </button>
            </div>
          </div>

          {midi.error && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
              {midi.error}
            </div>
          )}

          {/* Action Bindings Table */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {ACTION_ROWS.map((row) => {
              const binding = midi.bindings[row.id];
              const isLearning = midi.learningAction === row.id;
              return (
                <div
                  key={row.id}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition ${
                    isLearning
                      ? 'border-amber-400 bg-amber-500/15'
                      : 'border-white/10 bg-[#0d1018]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-zinc-100">
                      {isZh ? row.labelZh : row.labelEn}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px]">
                      {isLearning ? (
                        <span className="animate-pulse font-semibold text-amber-300">
                          {isZh ? '请踩下 MIDI 踏板...' : 'Press any MIDI pedal...'}
                        </span>
                      ) : binding ? (
                        <span className="text-sky-300">{binding.label}</span>
                      ) : (
                        <span className="text-zinc-600">{isZh ? '未绑定' : 'Unassigned'}</span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        midi.triggerAction(
                          row.id,
                          `Virtual · ${binding ? binding.label : row.id}`
                        )
                      }
                      title={isZh ? '虚拟模拟触发此动作' : 'Simulate trigger'}
                      className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-white/5 text-emerald-400 hover:bg-emerald-500/20"
                    >
                      <Play className="h-3 w-3 fill-current" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (isLearning) {
                          midi.cancelLearn();
                        } else {
                          if (!midi.connected && midi.supported) {
                            void midi.connectMidi();
                          }
                          midi.startLearn(row.id);
                        }
                      }}
                      className={`h-7 rounded-md border px-2 text-[11px] font-medium transition ${
                        isLearning
                          ? 'border-amber-400 bg-amber-500 text-zinc-950'
                          : 'border-white/10 bg-white/5 text-zinc-300 hover:border-amber-500/40 hover:text-amber-200'
                      }`}
                    >
                      {isLearning ? (isZh ? '取消' : 'Cancel') : isZh ? '学习' : 'Learn'}
                    </button>

                    {binding && (
                      <button
                        type="button"
                        onClick={() => midi.clearBinding(row.id)}
                        title={isZh ? '清除绑定' : 'Clear'}
                        className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 hover:bg-rose-500/15 hover:text-rose-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Live MIDI Monitor Log */}
          <div className="rounded-xl border border-white/10 bg-[#0b0e15] p-3">
            <div className="mb-1.5 text-[11px] font-semibold text-zinc-400">
              {isZh ? '实时 MIDI 信号监视器' : 'Live MIDI Monitor'}
            </div>
            {midi.logs.length === 0 ? (
              <div className="py-2 font-mono text-[11px] text-zinc-600">
                {isZh
                  ? '等待 MIDI 踏板信号（或点击上方绿色小三角模拟踩钉测试）...'
                  : 'Waiting for MIDI signal (or click a green play icon above to simulate)...'}
              </div>
            ) : (
              <ul className="max-h-28 space-y-1 overflow-y-auto font-mono text-[11px]">
                {midi.logs.map((entry) => (
                  <li key={entry.id} className="flex items-center justify-between gap-2 text-zinc-300">
                    <span>
                      <span className="mr-2 text-zinc-600">{entry.timestamp}</span>
                      {entry.message}
                    </span>
                    {entry.triggeredAction && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                        ⚡ {entry.triggeredAction}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
