import { useEffect, useRef } from 'react';
import { recordPracticeSession } from '@/db/libraryDb';
import { useStudioStore } from '@/store/useStudioStore';

export function toLocalDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Silently records local practice sessions into IndexedDB while the user
 * actively plays along with a score or practices in Wait Mode.
 */
export function usePracticeTracker() {
  const isPlaying = useStudioStore((s) => s.isPlaying);
  const activeTabId = useStudioStore((s) => s.activeTab.id);

  const startedAtRef = useRef<number | null>(null);
  const maxSpeedRef = useRef<number>(100);
  const tabIdRef = useRef<string>(activeTabId);
  const tabTitleRef = useRef<string>(useStudioStore.getState().scoreTitle);

  const flushSession = () => {
    if (startedAtRef.current === null) return;
    const elapsedSec = Math.round((Date.now() - startedAtRef.current) / 1000);
    startedAtRef.current = null;
    if (elapsedSec < 3) return;

    const store = useStudioStore.getState();
    const mode = store.speedTrainer.enabled ? 'trainer' : 'play';
    void recordPracticeSession({
      id: `ps-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      tabId: tabIdRef.current,
      tabTitle: tabTitleRef.current || store.activeTab.title,
      dateKey: toLocalDateKey(),
      durationSec: elapsedSec,
      maxSpeedPercent: maxSpeedRef.current,
      mode,
      createdAt: Date.now(),
    }).catch(() => {});
  };

  useEffect(() => {
    if (isPlaying) {
      const store = useStudioStore.getState();
      tabIdRef.current = store.activeTab.id;
      tabTitleRef.current = store.scoreTitle || store.activeTab.title;
      maxSpeedRef.current = Math.round(store.playbackSpeed * 100);
      startedAtRef.current = Date.now();

      const interval = window.setInterval(() => {
        const cur = useStudioStore.getState();
        maxSpeedRef.current = Math.max(
          maxSpeedRef.current,
          Math.round(cur.playbackSpeed * 100)
        );
        // Checkpoint every 45s so long sessions aren't lost on refresh
        if (startedAtRef.current && Date.now() - startedAtRef.current >= 45_000) {
          flushSession();
          startedAtRef.current = Date.now();
          maxSpeedRef.current = Math.round(cur.playbackSpeed * 100);
        }
      }, 2000);

      return () => {
        window.clearInterval(interval);
        flushSession();
      };
    } else {
      flushSession();
    }
    return undefined;
  }, [isPlaying, activeTabId]);
}
