import { Keyboard, ShieldCheck, X } from 'lucide-react';
import { useStudioStore } from '@/store/useStudioStore';

const SHORTCUTS = [
  { key: 'Space', desc: '播放 / 暂停' },
  { key: 'Esc', desc: '清除 A-B 选区或停止播放' },
  { key: '← / →', desc: '快退 / 快进 5 秒' },
  { key: '- / +', desc: '减速 / 加速 5%' },
  { key: 'L', desc: '开启 / 关闭循环播放' },
  { key: 'M', desc: '开启 / 关闭节拍器' },
  { key: 'C', desc: '开启 / 关闭预备拍' },
  { key: 'F', desc: '显示 / 隐藏实时指板' },
];

export function ShortcutsModal() {
  const open = useStudioStore((s) => s.showShortcutsModal);
  const setOpen = useStudioStore((s) => s.setShowShortcutsModal);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-white/15 bg-[#141925] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Keyboard className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-semibold text-zinc-100">快捷键与使用说明</h2>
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
            {SHORTCUTS.map((item) => (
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
              本地优先与版权声明
            </div>
            <p className="text-zinc-400">
              GP Tab Studio 为纯前端开源工具，内置示例曲谱均为无版权原创练习曲（CC0）。
              您导入的 Guitar Pro 文件仅在本地浏览器内存与 IndexedDB 中处理，不会上传至任何服务器。
              本工具与 Arobas Music 及 Guitar Pro 官方无任何隶属关系。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
