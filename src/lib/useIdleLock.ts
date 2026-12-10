import { useEffect, useRef } from 'react';
import { canLockSession, useApp } from '@/store/app';

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

export function useIdleLock(): void {
  const ready = useApp((s) => s.ready);
  const onboarded = useApp((s) => s.settings.onboarded);
  const idleLockMin = useApp((s) => s.settings.idleLockMin ?? 0);
  const user = useApp((s) => s.user);
  const users = useApp((s) => s.users);
  const locked = useApp((s) => s.locked);
  const lockScreen = useApp((s) => s.lockScreen);

  const lastActiveRef = useRef(0);

  useEffect(() => {
    const enabled = ready && onboarded && Boolean(user) && !locked && idleLockMin > 0 && canLockSession(user, users);
    if (!enabled) return;

    const timeoutMs = idleLockMin * 60_000;
    lastActiveRef.current = Date.now();

    const bump = () => {
      const now = Date.now();
      if (now - lastActiveRef.current > 1000) {
        lastActiveRef.current = now;
      }
    };

    const check = () => {
      if (Date.now() - lastActiveRef.current >= timeoutMs) {
        lockScreen('idle');
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') check();
    };

    for (const ev of ACTIVITY_EVENTS) {
      window.addEventListener(ev, bump, { passive: true });
    }
    document.addEventListener('visibilitychange', onVisibility);
    const timer = window.setInterval(check, 15_000);

    return () => {
      for (const ev of ACTIVITY_EVENTS) {
        window.removeEventListener(ev, bump);
      }
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(timer);
    };
  }, [ready, onboarded, idleLockMin, user, users, locked, lockScreen]);
}
