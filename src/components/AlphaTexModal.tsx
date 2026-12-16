import { useEffect, useState } from 'react';
import { Code2, Play, Save, Sparkles, X } from 'lucide-react';
import { ALPHATEX_STARTER_TEMPLATE } from '@/data/demoScores';
import { useI18n } from '@/i18n/useI18n';
import { useStudioStore } from '@/store/useStudioStore';

interface AlphaTexModalProps {
  onPreviewTex: (title: string, tex: string) => void;
  onSaveTexToLibrary: (title: string, tex: string) => Promise<void>;
}

export function AlphaTexModal({ onPreviewTex, onSaveTexToLibrary }: AlphaTexModalProps) {
  const { locale, t } = useI18n();
  const open = useStudioStore((s) => s.showAlphaTexModal);
  const setOpen = useStudioStore((s) => s.setShowAlphaTexModal);
  const activeTab = useStudioStore((s) => s.activeTab);

  const [title, setTitle] = useState('My Practice Riff');
  const [tex, setTex] = useState(ALPHATEX_STARTER_TEMPLATE);

  useEffect(() => {
    if (!open) return;
    if (activeTab.format === 'tex' && activeTab.tex) {
      setTitle(activeTab.title);
      setTex(activeTab.tex);
    } else {
      setTitle('My Practice Riff');
      setTex(ALPHATEX_STARTER_TEMPLATE);
    }
  }, [open, activeTab]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#141925] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Code2 className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-zinc-100">{t.alphaTexTitle}</h2>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Editor Body */}
        <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-5">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t.scoreNamePlaceholder}
              className="h-9 flex-1 rounded-lg border border-white/10 bg-[#0d1018] px-3 text-xs font-medium text-zinc-100 outline-none focus:border-amber-500/60"
            />
            <button
              type="button"
              onClick={() => {
                setTitle('My Practice Riff');
                setTex(ALPHATEX_STARTER_TEMPLATE);
              }}
              className="flex h-9 items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 text-xs text-zinc-300 transition hover:bg-white/10"
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              {t.loadTemplate}
            </button>
          </div>

          <textarea
            value={tex}
            onChange={(e) => setTex(e.target.value)}
            spellCheck={false}
            rows={14}
            className="w-full flex-1 resize-none rounded-xl border border-white/10 bg-[#0b0e15] p-3.5 font-mono text-xs leading-relaxed text-zinc-200 outline-none focus:border-sky-500/60"
          />

          <div className="rounded-xl border border-white/10 bg-[#0f131d] p-3 text-[11px] text-zinc-400">
            <div className="mb-1.5 font-semibold text-zinc-300">{t.cheatsheetTitle}</div>
            {locale === 'zh' ? (
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                <div>
                  <code className="text-amber-300">3.5</code> → 5 弦 3 品（格式：<code className="text-zinc-300">品位.弦号</code>，1=最细高音弦）
                </div>
                <div>
                  <code className="text-amber-300">(3.5 2.4 0.3)</code> → 同时弹响的和弦
                </div>
                <div>
                  <code className="text-amber-300">:8</code> / <code className="text-amber-300">:16</code> → 切换后续音符时值（8 分 / 16 分）
                </div>
                <div>
                  <code className="text-amber-300">\section "Chorus"</code> → 添加段落导航标记，<code className="text-amber-300">|</code> 分隔小节
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                <div>
                  <code className="text-amber-300">3.5</code> → Fret 3 on string 5 (<code className="text-zinc-300">fret.string</code>, 1 = highest string)
                </div>
                <div>
                  <code className="text-amber-300">(3.5 2.4 0.3)</code> → Chord played together
                </div>
                <div>
                  <code className="text-amber-300">:8</code> / <code className="text-amber-300">:16</code> → Switch duration (8th / 16th notes)
                </div>
                <div>
                  <code className="text-amber-300">\section "Chorus"</code> → Add section marker, <code className="text-amber-300">|</code> separates bars
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-white/10 bg-[#10141f] px-5 py-3">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg border border-white/10 bg-white/5 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/10"
          >
            {t.cancel}
          </button>
          <button
            type="button"
            onClick={() => {
              onPreviewTex(title.trim() || 'Untitled AlphaTex', tex);
              setOpen(false);
            }}
            className="flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3.5 py-2 text-xs font-semibold text-sky-300 transition hover:bg-sky-500/25"
          >
            <Play className="h-3.5 w-3.5" />
            {t.previewNow}
          </button>
          <button
            type="button"
            onClick={async () => {
              await onSaveTexToLibrary(title.trim() || 'Untitled AlphaTex', tex);
              setOpen(false);
            }}
            className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-amber-400"
          >
            <Save className="h-3.5 w-3.5" />
            {t.saveAndOpen}
          </button>
        </div>
      </div>
    </div>
  );
}
