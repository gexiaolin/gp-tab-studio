import { useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  Disc3,
  Download,
  Eye,
  EyeOff,
  Loader2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  RUST_SOUNDFONT_PROFILES,
  type RustSoundFontParams,
} from '@/audio/rustSoundFontGenerator';
import { useI18n } from '@/i18n/useI18n';
import { useStudioStore } from '@/store/useStudioStore';
import { formatFileSize, midiToNoteName } from '@/utils/music';

interface TrackMixerDrawerProps {
  onToggleTrackSelection: (trackIndex: number) => void;
  onSetTrackMute: (trackIndex: number, mute: boolean) => void;
  onSetTrackSolo: (trackIndex: number, solo: boolean) => void;
  onSetTrackVolume: (trackIndex: number, volume: number) => void;
  onSetTrackTranspose: (trackIndex: number, semitones: number) => void;
  onImportSoundFont: (file: File) => Promise<void>;
  onSelectSoundFont: (id: string) => void;
  onDeleteSoundFont: (id: string) => Promise<void>;
  rustSf2Params: RustSoundFontParams;
  onChangeRustSf2Params: (next: RustSoundFontParams) => void;
  isGeneratingRustSf2: boolean;
  rustSf2Meta: { size: number; elapsedMs: number } | null;
  onApplyRustSoundFont: (params: RustSoundFontParams) => Promise<void>;
  onExportRustSoundFont: (params: RustSoundFontParams) => Promise<void>;
}

export function TrackMixerDrawer({
  onToggleTrackSelection,
  onSetTrackMute,
  onSetTrackSolo,
  onSetTrackVolume,
  onSetTrackTranspose,
  onImportSoundFont,
  onSelectSoundFont,
  onDeleteSoundFont,
  rustSf2Params,
  onChangeRustSf2Params,
  isGeneratingRustSf2,
  rustSf2Meta,
  onApplyRustSoundFont,
  onExportRustSoundFont,
}: TrackMixerDrawerProps) {
  const { locale, t } = useI18n();
  const isZh = locale === 'zh';
  const sfInputRef = useRef<HTMLInputElement>(null);
  const [showRustTuning, setShowRustTuning] = useState(false);

  const showMixer = useStudioStore((s) => s.showMixer);
  const toggleMixer = useStudioStore((s) => s.toggleMixer);
  const tracks = useStudioStore((s) => s.tracks);
  const customSoundFonts = useStudioStore((s) => s.customSoundFonts);
  const activeSoundFontId = useStudioStore((s) => s.activeSoundFontId);

  if (!showMixer) return null;

  const isRustSf2Active = activeSoundFontId === 'rust-physical';

  return (
    <>
      <div
        className="fixed inset-0 z-20 bg-black/50 backdrop-blur-[1px] xl:hidden"
        onClick={toggleMixer}
      />
      <aside className="absolute inset-y-0 right-0 z-30 flex w-80 shrink-0 flex-col border-l border-white/10 bg-[#10141e] shadow-2xl shadow-black/60 select-none xl:static xl:shadow-none">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
            <SlidersHorizontal className="h-4 w-4 text-amber-400" />
            <span>{t.mixerHeader}</span>
          </div>
          <button
            type="button"
            onClick={toggleMixer}
            className="rounded p-1 text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-3.5">
          {/* Track List */}
          <div>
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                {t.trackControls} ({tracks.length})
              </span>
              <span className="text-[10px] text-zinc-500">{t.multiTrackHint}</span>
            </div>

            <div className="space-y-2.5">
              {tracks.map((track) => (
                <div
                  key={track.index}
                  className={`rounded-xl border p-3 transition ${
                    track.selected
                      ? 'border-amber-500/35 bg-amber-500/[0.06]'
                      : 'border-white/10 bg-white/[0.02]'
                  }`}
                >
                  {/* Row 1: Visibility, Name, Solo/Mute */}
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onToggleTrackSelection(track.index)}
                        className={`rounded-md p-1 transition ${
                          track.selected
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-white/5 text-zinc-500 hover:text-zinc-200'
                        }`}
                      >
                        {track.selected ? (
                          <Eye className="h-3.5 w-3.5" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-zinc-100">
                          {track.name}
                        </div>
                        <div className="truncate font-mono text-[10px] text-zinc-500">
                          {track.isPercussion
                            ? t.percussionLabel
                            : track.tuning.length > 0
                              ? `${track.stringCount}${t.stringsUnit} · ${track.tuning.map((m) => midiToNoteName(m)).join(' ')}`
                              : t.standardInstrument}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onSetTrackMute(track.index, !track.mute)}
                        title="Mute"
                        className={`h-6 w-6 rounded font-mono text-[11px] font-bold transition ${
                          track.mute
                            ? 'bg-rose-500 text-zinc-950'
                            : 'border border-white/10 bg-white/5 text-zinc-400 hover:text-zinc-100'
                        }`}
                      >
                        M
                      </button>
                      <button
                        type="button"
                        onClick={() => onSetTrackSolo(track.index, !track.solo)}
                        title="Solo"
                        className={`h-6 w-6 rounded font-mono text-[11px] font-bold transition ${
                          track.solo
                            ? 'bg-emerald-500 text-zinc-950'
                            : 'border border-white/10 bg-white/5 text-zinc-400 hover:text-zinc-100'
                        }`}
                      >
                        S
                      </button>
                    </div>
                  </div>

                  {/* Row 2: Volume */}
                  <div className="mb-2 flex items-center gap-2">
                    <Volume2 className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                    <input
                      type="range"
                      aria-label={`${track.name} volume`}
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={track.volume}
                      onChange={(e) => onSetTrackVolume(track.index, Number(e.target.value))}
                      className="studio-slider flex-1"
                    />
                    <span className="w-9 text-right font-mono text-[10px] text-zinc-400">
                      {Math.round(track.volume * 100)}%
                    </span>
                  </div>

                  {/* Row 3: Transpose */}
                  {!track.isPercussion && (
                    <div className="flex items-center justify-between text-[11px] text-zinc-400">
                      <span>{t.transposeSemitones}</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            onSetTrackTranspose(track.index, Math.max(-12, track.transpose - 1))
                          }
                          className="h-5 w-5 rounded border border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10"
                        >
                          -
                        </button>
                        <span className="w-8 text-center font-mono text-zinc-200">
                          {track.transpose > 0 ? `+${track.transpose}` : track.transpose}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onSetTrackTranspose(track.index, Math.min(12, track.transpose + 1))
                          }
                          className="h-5 w-5 rounded border border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* SoundFont Engine & Rust Physical Guitar Studio */}
          <div className="border-t border-white/10 pt-4">
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                <Disc3 className="h-3.5 w-3.5 text-sky-400" />
                {t.soundFontTitle}
              </span>
            </div>

            <input
              ref={sfInputRef}
              type="file"
              accept=".sf2,.sf3"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  void onImportSoundFont(file);
                  e.target.value = '';
                }
              }}
            />

            <div className="space-y-2">
              {/* 1. Rust Physical-Modeling Guitar & Bass SoundFont Studio (Zero External Downloads) */}
              <div
                className={`rounded-xl border p-3 transition ${
                  isRustSf2Active
                    ? 'border-orange-500/50 bg-gradient-to-b from-orange-500/[0.12] to-amber-500/[0.04]'
                    : 'border-white/10 bg-white/[0.03]'
                }`}
              >
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
                      <Cpu className="h-3.5 w-3.5 shrink-0 text-orange-400" />
                      <span className="truncate">
                        {isZh ? 'Rust 物理建模吉他音色' : 'Rust Physical Guitars'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[10px] leading-snug text-zinc-400">
                      {isZh
                        ? '离线合成木吉他/电吉他/贝斯（GM 24–39），自动保留鼓组与其他乐器'
                        : 'Offline Karplus-Strong guitars & basses (GM 24–39), layered over GM base'}
                    </p>
                  </div>
                  {isRustSf2Active && (
                    <span className="flex shrink-0 items-center gap-0.5 rounded-full border border-orange-400/40 bg-orange-500/20 px-1.5 py-0.5 font-mono text-[9px] font-bold text-orange-200">
                      <Check className="h-2.5 w-2.5" />
                      ON
                    </span>
                  )}
                </div>

                {/* 4 One-Click Tone Profile Pills */}
                <div className="grid grid-cols-2 gap-1.5">
                  {RUST_SOUNDFONT_PROFILES.map((profile) => {
                    const selected = rustSf2Params.styleId === profile.id;
                    return (
                      <button
                        key={profile.id}
                        type="button"
                        disabled={isGeneratingRustSf2}
                        title={isZh ? profile.descZh : profile.descEn}
                        onClick={() => {
                          const next: RustSoundFontParams = {
                            styleId: profile.id,
                            ...profile.defaults,
                          };
                          onChangeRustSf2Params(next);
                          void onApplyRustSoundFont(next);
                        }}
                        className={`rounded-lg border px-2 py-1.5 text-left text-[11px] font-medium transition disabled:opacity-50 ${
                          selected && isRustSf2Active
                            ? 'border-orange-400/60 bg-orange-500/25 text-orange-100'
                            : selected
                              ? 'border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                              : 'border-white/10 bg-[#0d1018]/80 text-zinc-300 hover:border-orange-400/40 hover:text-zinc-100'
                        }`}
                      >
                        <div className="truncate">{isZh ? profile.nameZh : profile.nameEn}</div>
                      </button>
                    );
                  })}
                </div>

                {/* Collapsible Fine-Tune Tone Sliders */}
                <button
                  type="button"
                  onClick={() => setShowRustTuning((v) => !v)}
                  className="mt-2 flex w-full items-center justify-between rounded-md px-1 py-1 text-[10px] font-medium text-zinc-400 transition hover:bg-white/5 hover:text-zinc-200"
                >
                  <span className="flex items-center gap-1">
                    <Sparkles className="h-3 w-3 text-amber-400" />
                    {isZh ? '自定义弦亮 / 共鸣 / 失真参数' : 'Customize Brightness / Body / Drive'}
                  </span>
                  {showRustTuning ? (
                    <ChevronUp className="h-3 w-3" />
                  ) : (
                    <ChevronDown className="h-3 w-3" />
                  )}
                </button>

                {showRustTuning && (
                  <div className="mt-1.5 space-y-2 rounded-lg border border-white/10 bg-[#0b0e16] p-2.5 text-[11px]">
                    <div>
                      <div className="mb-0.5 flex justify-between text-zinc-400">
                        <span>{isZh ? '琴弦亮度 (Brightness)' : 'Brightness'}</span>
                        <span className="font-mono text-amber-300">
                          {Math.round(rustSf2Params.brightness * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.02}
                        value={rustSf2Params.brightness}
                        onChange={(e) =>
                          onChangeRustSf2Params({
                            ...rustSf2Params,
                            brightness: Number(e.target.value),
                          })
                        }
                        className="studio-slider w-full"
                      />
                    </div>
                    <div>
                      <div className="mb-0.5 flex justify-between text-zinc-400">
                        <span>{isZh ? '琴体共鸣 (Body)' : 'Body Resonance'}</span>
                        <span className="font-mono text-amber-300">
                          {Math.round(rustSf2Params.bodyRes * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.02}
                        value={rustSf2Params.bodyRes}
                        onChange={(e) =>
                          onChangeRustSf2Params({
                            ...rustSf2Params,
                            bodyRes: Number(e.target.value),
                          })
                        }
                        className="studio-slider w-full"
                      />
                    </div>
                    <div>
                      <div className="mb-0.5 flex justify-between text-zinc-400">
                        <span>{isZh ? '箱头失真 (Drive)' : 'Tube Drive'}</span>
                        <span className="font-mono text-orange-300">
                          {Math.round(rustSf2Params.driveAmt * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.02}
                        value={rustSf2Params.driveAmt}
                        onChange={(e) =>
                          onChangeRustSf2Params({
                            ...rustSf2Params,
                            driveAmt: Number(e.target.value),
                          })
                        }
                        className="studio-slider w-full"
                      />
                    </div>
                  </div>
                )}

                {/* Generate & Export Row */}
                <div className="mt-2.5 flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isGeneratingRustSf2}
                    onClick={() => void onApplyRustSoundFont(rustSf2Params)}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-950 transition hover:brightness-110 disabled:opacity-60"
                  >
                    {isGeneratingRustSf2 ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        {isZh ? 'Rust 合成中...' : 'Synthesizing...'}
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5" />
                        {isRustSf2Active
                          ? isZh
                            ? '应用当前参数'
                            : 'Apply Params'
                          : isZh
                            ? '⚡ 生成并启用'
                            : '⚡ Synthesize & Use'}
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={isGeneratingRustSf2}
                    onClick={() => void onExportRustSoundFont(rustSf2Params)}
                    title={isZh ? '导出标准 .sf2 音色库文件到本地' : 'Export standard .sf2 SoundFont file'}
                    className="flex h-7 items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 text-[11px] font-medium text-zinc-300 transition hover:bg-white/10 hover:text-zinc-100 disabled:opacity-50"
                  >
                    <Download className="h-3 w-3" />
                    <span>.sf2</span>
                  </button>
                </div>

                {rustSf2Meta && (
                  <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-zinc-500">
                    <span>⚡ Rust WASM SF2</span>
                    <span>
                      {formatFileSize(rustSf2Meta.size)} · {rustSf2Meta.elapsedMs}ms
                    </span>
                  </div>
                )}
              </div>

              {/* 2. Built-in Sonivox GM */}
              <button
                type="button"
                onClick={() => onSelectSoundFont('builtin')}
                className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs transition ${
                  activeSoundFontId === 'builtin'
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                    : 'border-white/10 bg-white/[0.02] text-zinc-300 hover:bg-white/[0.06]'
                }`}
              >
                <div>
                  <div className="font-medium">{t.soundFontBuiltinName}</div>
                  <div className="text-[10px] text-zinc-400">{t.soundFontBuiltinDesc}</div>
                </div>
                {activeSoundFontId === 'builtin' && <Check className="h-4 w-4 text-sky-400" />}
              </button>

              {/* 3. Custom Local SoundFonts */}
              {customSoundFonts.map((sf) => {
                const active = activeSoundFontId === sf.id;
                return (
                  <div
                    key={sf.id}
                    onClick={() => onSelectSoundFont(sf.id)}
                    className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition ${
                      active
                        ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                        : 'border-white/10 bg-white/[0.02] text-zinc-300 hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium">{sf.name}</div>
                      <div className="text-[10px] text-zinc-400">{formatFileSize(sf.size)}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {active && <Check className="h-4 w-4 text-sky-400" />}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void onDeleteSoundFont(sf.id);
                        }}
                        title={t.soundFontDelete}
                        className="rounded p-1 text-zinc-500 hover:bg-rose-500/15 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}

              <button
                type="button"
                onClick={() => sfInputRef.current?.click()}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-white/15 bg-white/[0.03] px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-sky-400/50 hover:bg-sky-500/10 hover:text-sky-200"
              >
                <Upload className="h-3.5 w-3.5" />
                {t.soundFontImport}
              </button>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
