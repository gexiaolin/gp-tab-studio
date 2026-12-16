import { useRef } from 'react';
import {
  Check,
  Disc3,
  Eye,
  EyeOff,
  SlidersHorizontal,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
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
}: TrackMixerDrawerProps) {
  const { t } = useI18n();
  const sfInputRef = useRef<HTMLInputElement>(null);

  const showMixer = useStudioStore((s) => s.showMixer);
  const toggleMixer = useStudioStore((s) => s.toggleMixer);
  const tracks = useStudioStore((s) => s.tracks);
  const customSoundFonts = useStudioStore((s) => s.customSoundFonts);
  const activeSoundFontId = useStudioStore((s) => s.activeSoundFontId);

  if (!showMixer) return null;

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

          {/* Custom SoundFont Switcher */}
          <div className="border-t border-white/10 pt-4">
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                <Disc3 className="h-3.5 w-3.5 text-sky-400" />
                {t.soundFontTitle}
              </span>
            </div>

            <p className="mb-2.5 px-1 text-[11px] leading-relaxed text-zinc-500">
              {t.soundFontHint}
            </p>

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

            <div className="space-y-1.5">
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
                className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-white/15 bg-white/[0.03] px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-sky-400/50 hover:bg-sky-500/10 hover:text-sky-200"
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
