import { Keyboard, ShieldCheck, X } from 'lucide-react';
import { useI18n } from '@/i18n/useI18n';
import { useStudioStore } from '@/store/useStudioStore';

export function ShortcutsModal() {
  const { t } = useI18n();
  const open = useStudioStore((s) => s.showShortcutsModal);
  const setOpen = useStudioStore((s) => s.setShowShortcutsModal);

  if (!open) return null;

  const shortcuts = [
    { key: 'Space', desc: t.shortcutPlayPause },
    { key: 'Esc', desc: t.shortcutStopClear },
    { key: '← / →', desc: t.shortcutSeek },
    { key: '- / +', desc: t.shortcutSpeed },
    { key: 'L', desc: t.shortcutLoop },
    { key: 'M', desc: t.shortcutMetronome },
    { key: 'C', desc: t.shortcutCountIn },
    { key: 'F', desc: t.shortcutFretboard },
    { key: 'T', desc: t.shortcutTuner },
    { key: 'B', desc: t.shortcutBacking },
    { key: 'W', desc: t.shortcutWaitMode },
    { key: 'P', desc: t.shortcutPedalboard },
    { key: '?', desc: t.shortcutHelp },
  ];

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-white/15 bg-[#141925] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Keyboard className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-semibold text-zinc-100">{t.shortcutsTitle}</h2>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="grid grid-cols-2 gap-2">
            {shortcuts.map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between rounded-lg border border-white/10 bg-[#0d1018] px-3 py-2 text-xs"
              >
                <span className="text-zinc-300">{item.desc}</span>
                <kbd className="rounded border border-white/15 bg-white/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
                  {item.key}
                </kbd>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3.5 text-xs leading-relaxed text-zinc-300">
            <div className="mb-1 flex items-center gap-1.5 font-semibold text-emerald-300">
              <ShieldCheck className="h-4 w-4" />
              {t.copyrightTitle}
            </div>
            <p className="text-zinc-400">{t.copyrightDesc}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
