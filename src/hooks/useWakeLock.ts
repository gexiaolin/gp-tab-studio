import { useCallback, useEffect, useRef, useState } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: (type: 'release', listener: () => void) => void;
}

export function useWakeLock() {
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  const [active, setActive] = useState(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);
  const desiredRef = useRef(false);

  const requestLock = useCallback(async () => {
    if (!supported) return;
    try {
      const nav = navigator as Navigator & {
        wakeLock: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
      };
      const sentinel = await nav.wakeLock.request('screen');
      sentinelRef.current = sentinel;
      setActive(true);
      sentinel.addEventListener('release', () => {
        sentinelRef.current = null;
        setActive(false);
      });
    } catch {
      setActive(false);
    }
  }, [supported]);

  const releaseLock = useCallback(async () => {
    desiredRef.current = false;
    if (sentinelRef.current && !sentinelRef.current.released) {
      try {
        await sentinelRef.current.release();
      } catch {
        // Ignore release errors when tab is already hidden
      }
    }
    sentinelRef.current = null;
    setActive(false);
  }, []);

  const toggle = useCallback(async () => {
    if (active) {
      await releaseLock();
    } else {
      desiredRef.current = true;
      await requestLock();
    }
  }, [active, releaseLock, requestLock]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && desiredRef.current && !sentinelRef.current) {
        void requestLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (sentinelRef.current && !sentinelRef.current.released) {
        void sentinelRef.current.release();
      }
    };
  }, [requestLock]);

  return { supported, active, toggle };
}
