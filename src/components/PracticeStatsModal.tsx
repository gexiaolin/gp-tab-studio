import { useEffect, useMemo, useState } from 'react';
import { BarChart3, Clock, Flame, Gauge, Music2, Trash2, X } from 'lucide-react';
import { clearAllPracticeSessions, listAllPracticeSessions } from '@/db/libraryDb';
import { toLocalDateKey } from '@/hooks/usePracticeTracker';
import { useI18n } from '@/i18n/useI18n';
import { useStudioStore } from '@/store/useStudioStore';
import type { PracticeSessionRecord } from '@/types/tab';

function formatDurationHuman(totalSec: number, isZh: boolean): string {
  if (totalSec < 60) return isZh ? `${totalSec} 秒` : `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours > 0) {
    return isZh ? `${hours} 小时 ${remMins} 分` : `${hours}h ${remMins}m`;
  }
  return isZh ? `${mins} 分钟` : `${mins}m`;
}

export function PracticeStatsModal() {
  const { locale } = useI18n();
  const isZh = locale === 'zh';

  const open = useStudioStore((s) => s.showStatsModal);
  const setOpen = useStudioStore((s) => s.setShowStatsModal);

  const [sessions, setSessions] = useState<PracticeSessionRecord[]>([]);

  useEffect(() => {
    if (!open) return;
    void listAllPracticeSessions()
      .then(setSessions)
      .catch(() => setSessions([]));
  }, [open]);

  const stats = useMemo(() => {
    const totalSec = sessions.reduce((acc, s) => acc + s.durationSec, 0);
    const byDate = new Map<string, number>();
    const bySong = new Map<
      string,
      { tabId: string; title: string; totalSec: number; maxSpeed: number; sessionsCount: number }
    >();

    let highestSpeed = 0;

    for (const s of sessions) {
      byDate.set(s.dateKey, (byDate.get(s.dateKey) ?? 0) + s.durationSec);
      if (s.maxSpeedPercent > highestSpeed) highestSpeed = s.maxSpeedPercent;

      const cur = bySong.get(s.tabId);
      if (cur) {
        cur.totalSec += s.durationSec;
        cur.maxSpeed = Math.max(cur.maxSpeed, s.maxSpeedPercent);
        cur.sessionsCount += 1;
      } else {
        bySong.set(s.tabId, {
          tabId: s.tabId,
          title: s.tabTitle,
          totalSec: s.durationSec,
          maxSpeed: s.maxSpeedPercent,
          sessionsCount: 1,
        });
      }
    }

    // Calculate current daily practice streak
    let streakDays = 0;
    const today = new Date();
    for (let offset = 0; offset < 365; offset += 1) {
      const d = new Date(today);
      d.setDate(today.getDate() - offset);
      const key = toLocalDateKey(d);
      if ((byDate.get(key) ?? 0) > 0) {
        streakDays += 1;
      } else if (offset === 0) {
        // Still allow counting streak up to yesterday if user hasn't finished today yet
        continue;
      } else {
        break;
      }
    }

    // Build 16-week (112 days) GitHub-style heatmap grid ending today
    const heatmapDays: { dateKey: string; sec: number }[] = [];
    for (let offset = 111; offset >= 0; offset -= 1) {
      const d = new Date(today);
      d.setDate(today.getDate() - offset);
      const key = toLocalDateKey(d);
      heatmapDays.push({ dateKey: key, sec: byDate.get(key) ?? 0 });
    }

    const songs = Array.from(bySong.values()).sort((a, b) => b.totalSec - a.totalSec);

    return {
      totalSec,
      streakDays,
      songsCount: songs.length,
      highestSpeed,
      heatmapDays,
      songs,
    };
  }, [sessions]);

  if (!open) return null;

  const getCellColor = (sec: number) => {
    if (sec <= 0) return 'bg-white/[0.05] border-white/5';
    if (sec < 120) return 'bg-emerald-950 border-emerald-700/60';
    if (sec < 600) return 'bg-emerald-800 border-emerald-600/70';
    if (sec < 1500) return 'bg-emerald-600 border-emerald-400/70';
    return 'bg-emerald-400 border-emerald-300 shadow-[0_0_8px_rgba(52,211,153,0.45)]';
  };

  // Group 112 days into 16 weekly columns of 7 rows
  const weeks: { dateKey: string; sec: number }[][] = [];
  for (let w = 0; w < 16; w += 1) {
    weeks.push(stats.heatmapDays.slice(w * 7, w * 7 + 7));
  }

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#141925] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-emerald-400" />
              <h2 className="text-sm font-semibold text-zinc-100">
                {isZh ? '本地练琴热力图 & 速度成长记录' : 'Practice Heatmap & Speed Progress'}
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              {isZh
                ? '全部记录仅保存在本机 IndexedDB，播放或练琴时自动统计'
                : 'Tracked automatically while playing — 100% private in local IndexedDB'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* 4 KPI Cards */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-white/10 bg-[#0d1018] p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                <Clock className="h-3.5 w-3.5 text-sky-400" />
                {isZh ? '累计练琴' : 'Total Time'}
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-zinc-100">
                {formatDurationHuman(stats.totalSec, isZh)}
              </div>
            </div>

            <div className="rounded-xl border border-white/10 bg-[#0d1018] p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                <Flame className="h-3.5 w-3.5 text-orange-400" />
                {isZh ? '连续打卡' : 'Day Streak'}
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-orange-300">
                {stats.streakDays} {isZh ? '天' : 'd'}
              </div>
            </div>

            <div className="rounded-xl border border-white/10 bg-[#0d1018] p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                <Music2 className="h-3.5 w-3.5 text-amber-400" />
                {isZh ? '练过曲目' : 'Songs'}
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-amber-300">
                {stats.songsCount}
              </div>
            </div>

            <div className="rounded-xl border border-white/10 bg-[#0d1018] p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                <Gauge className="h-3.5 w-3.5 text-emerald-400" />
                {isZh ? '最高突破速度' : 'Peak Speed'}
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-emerald-300">
                {stats.highestSpeed > 0 ? `${stats.highestSpeed}%` : '--'}
              </div>
            </div>
          </div>

          {/* 16-Week GitHub-Style Activity Heatmap */}
          <div className="rounded-xl border border-white/10 bg-[#0d1018] p-4">
            <div className="mb-3 flex items-center justify-between text-xs">
              <span className="font-semibold text-zinc-200">
                {isZh ? '近 16 周练琴热力图' : 'Last 16 Weeks Activity'}
              </span>
              <div className="flex items-center gap-1 text-[10px] text-zinc-500">
                <span>{isZh ? '少' : 'Less'}</span>
                <span className="h-3 w-3 rounded-[3px] border border-white/5 bg-white/[0.05]" />
                <span className="h-3 w-3 rounded-[3px] bg-emerald-950" />
                <span className="h-3 w-3 rounded-[3px] bg-emerald-800" />
                <span className="h-3 w-3 rounded-[3px] bg-emerald-600" />
                <span className="h-3 w-3 rounded-[3px] bg-emerald-400" />
                <span>{isZh ? '多' : 'More'}</span>
              </div>
            </div>

            <div className="overflow-x-auto pb-1">
              <div className="flex min-w-[440px] justify-between gap-1.5">
                {weeks.map((week, wIdx) => (
                  <div key={wIdx} className="flex flex-1 flex-col gap-1.5">
                    {week.map((day) => (
                      <div
                        key={day.dateKey}
                        title={`${day.dateKey}: ${formatDurationHuman(day.sec, isZh)}`}
                        className={`aspect-square w-full rounded-[4px] border transition ${getCellColor(day.sec)}`}
                      />
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Per-Song Speed Progress Bars */}
          <div>
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-zinc-200">
                {isZh ? '曲目练习时长与速度突破' : 'Song Practice & Peak Speed'}
              </span>
              {sessions.length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    await clearAllPracticeSessions();
                    setSessions([]);
                  }}
                  className="flex items-center gap-1 text-[11px] text-zinc-500 hover:text-rose-400"
                >
                  <Trash2 className="h-3 w-3" />
                  {isZh ? '清空记录' : 'Clear'}
                </button>
              )}
            </div>

            {stats.songs.length === 0 ? (
              <div className="rounded-xl border border-white/5 bg-[#0d1018] p-5 text-center text-xs text-zinc-500">
                {isZh
                  ? '暂无练琴记录，开始播放任意曲谱超过 3 秒后会自动点亮今日热力格子！'
                  : 'No practice sessions yet — play along with any score for 3+ seconds to light up today!'}
              </div>
            ) : (
              <div className="space-y-2">
                {stats.songs.map((song) => {
                  const pctBar = Math.min(100, Math.round((song.maxSpeed / 120) * 100));
                  return (
                    <div
                      key={song.tabId}
                      className="rounded-xl border border-white/10 bg-[#0d1018] px-3.5 py-2.5"
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-medium text-zinc-100">{song.title}</span>
                        <div className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
                          <span className="text-zinc-400">
                            {formatDurationHuman(song.totalSec, isZh)}
                          </span>
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-semibold text-emerald-300">
                            MAX {song.maxSpeed}%
                          </span>
                        </div>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-amber-400 to-emerald-400"
                          style={{ width: `${pctBar}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
