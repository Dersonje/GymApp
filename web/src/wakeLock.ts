import { useEffect } from 'react';

// Keep the screen on while mounted (Screen Wake Lock API — iOS 16.4+, needs https +
// a user-visible page). iOS drops the lock when the app is backgrounded, so we
// re-request whenever the page becomes visible again. No-op where unsupported.
export function useWakeLock(active = true) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    const request = async () => {
      try { lock = await navigator.wakeLock.request('screen'); } catch { /* low power mode, not visible, etc. */ }
    };
    const onVisible = () => { if (document.visibilityState === 'visible') void request(); };
    void request();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      lock?.release().catch(() => {});
    };
  }, [active]);
}
