import { useCallback, useEffect, useMemo, useState } from 'react';
import { hasPin, type LockoutRecord, nextLockout, verifyPin } from '@/core/pin';
import { kvGet, kvSet } from '@/db/db';
import type { User } from '@/db/types';
import { Button } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { Logo } from '@/components/Logo';
import { recordAudit } from '@/services/auditLog';
import { useApp, useT } from '@/store/app';

const LOCK_KEY = (userId: string) => `auth.lockout.${userId}`;
const MAX_PIN_LEN = 6;
const MIN_PIN_LEN = 4;

export function LockScreen() {
  const t = useT();
  const user = useApp((s) => s.user);
  const users = useApp((s) => s.users);
  const shopName = useApp((s) => s.settings.shopName);
  const unlockScreen = useApp((s) => s.unlockScreen);
  const signOut = useApp((s) => s.signOut);

  const candidates = useMemo<User[]>(() => {
    const out: User[] = [];
    if (user && hasPin(user)) out.push(user);
    for (const u of users) {
      if ((u.role === 'owner' || u.role === 'manager') && hasPin(u) && !out.some((x) => x.id === u.id)) {
        out.push(u);
      }
    }
    return out;
  }, [user, users]);

  const [selectedId, setSelectedId] = useState<string>(() => candidates[0]?.id ?? '');
  const target = useMemo(
    () => candidates.find((c) => c.id === selectedId) ?? candidates[0] ?? null,
    [candidates, selectedId],
  );

  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [shake, setShake] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lockout, setLockout] = useState<LockoutRecord>({ fails: 0, until: 0 });
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!target) return;
    let alive = true;
    void kvGet<LockoutRecord>(LOCK_KEY(target.id)).then((rec) => {
      if (alive) setLockout(rec ?? { fails: 0, until: 0 });
    });
    return () => {
      alive = false;
    };
  }, [target]);

  const remainingSec = lockout.until > now ? Math.ceil((lockout.until - now) / 1000) : 0;

  useEffect(() => {
    if (lockout.until <= Date.now()) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [lockout.until]);

  const submitPin = useCallback(
    async (value: string) => {
      if (!target || busy || remainingSec > 0) return;
      if (value.length < MIN_PIN_LEN) return;
      setBusy(true);
      try {
        const ok = await verifyPin(value, target);
        if (ok) {
          await kvSet(LOCK_KEY(target.id), { fails: 0, until: 0 });
          unlockScreen(target.id !== user?.id ? target : undefined);
          return;
        }
        const next = nextLockout(lockout, Date.now());
        await kvSet(LOCK_KEY(target.id), next);
        setLockout(next);
        setNow(Date.now());
        setPin('');
        setShake(true);
        setError(t('auth.wrongPin'));
        window.setTimeout(() => setShake(false), 360);
        void recordAudit('auth.unlock_failed', { id: target.id, name: target.name });
      } finally {
        setBusy(false);
      }
    },
    [busy, lockout, remainingSec, t, target, unlockScreen, user?.id],
  );

  const pushDigit = useCallback(
    (digit: string) => {
      if (busy || remainingSec > 0) return;
      setError('');
      setPin((prev) => (prev.length < MAX_PIN_LEN ? `${prev}${digit}` : prev));
    },
    [busy, remainingSec],
  );

  const backspace = useCallback(() => {
    if (busy) return;
    setError('');
    setPin((prev) => prev.slice(0, -1));
  }, [busy]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        pushDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        backspace();
      } else if (e.key === 'Enter' && pin.length >= MIN_PIN_LEN) {
        e.preventDefault();
        void submitPin(pin);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setPin('');
        setError('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [backspace, pin, pushDigit, submitPin]);

  const roleLabel = (role: User['role']) => {
    const key = role === 'owner' ? 'user.roleOwner' : role === 'manager' ? 'user.roleManager' : 'user.roleCashier';
    return t(key);
  };

  return (
    <div
      className="lock-curtain"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lock-screen-title"
    >
      <div className="lock-card">
        <div className="lock-head">
          <div className="row gap-10">
            <Logo size={32} />
            <div className="lock-brand">
              <div className="lock-shop">{shopName || t('app.name')}</div>
              <div className="lock-status">
                <Icon name="lock" size={13} />
                <span>{t('sec.lockedBadge')}</span>
              </div>
            </div>
          </div>
          {users.length > 1 && (
            <Button variant="ghost" size="sm" onClick={() => void signOut()}>
              {t('sec.switchStaff')}
            </Button>
          )}
        </div>

        <h1 id="lock-screen-title" className="lock-title">
          {t('sec.lockTitle')}
        </h1>
        <p className="lock-sub">{t('sec.lockHint')}</p>

        {candidates.length > 1 && (
          <div className="lock-candidates" role="group" aria-label={t('sec.verifyAs')}>
            {candidates.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`lock-candidate ${target?.id === c.id ? 'is-active' : ''}`}
                onClick={() => {
                  setSelectedId(c.id);
                  setPin('');
                  setError('');
                }}
              >
                <span className="avatar" style={{ background: c.color, width: 22, height: 22, fontSize: 11 }}>
                  {c.name.trim().slice(0, 1).toUpperCase()}
                </span>
                <span>{c.name}</span>
              </button>
            ))}
          </div>
        )}

        {target && (
          <div className="lock-who">
            <span className="avatar" style={{ background: target.color, width: 40, height: 40, fontSize: 16 }}>
              {target.name.trim().slice(0, 1).toUpperCase()}
            </span>
            <div>
              <div className="lock-who-name">{target.name}</div>
              <div className="lock-who-role">{roleLabel(target.role)}</div>
            </div>
          </div>
        )}

        <div className={`pin-dots ${shake ? 'is-shake' : ''}`} role="img" aria-live="polite" aria-label={`PIN ${pin.length} digits`}>
          {Array.from({ length: Math.max(4, pin.length) }).map((_, i) => (
            <span key={i} className={`pin-dot ${i < pin.length ? 'on' : ''}`} />
          ))}
        </div>

        {remainingSec > 0 ? (
          <p className="lock-err" role="alert">
            {t('auth.lockedOut', { sec: remainingSec })}
          </p>
        ) : error ? (
          <p className="lock-err" role="alert">
            {error}
          </p>
        ) : (
          <p className="lock-note">{t('sec.pinKeepCart')}</p>
        )}

        <div className="keypad lock-keypad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <button
              key={d}
              type="button"
              className="key"
              disabled={busy || remainingSec > 0}
              onClick={() => pushDigit(d)}
            >
              {d}
            </button>
          ))}
          <button
            type="button"
            className="keypad-clear"
            disabled={busy || pin.length === 0}
            aria-label="Clear PIN"
            onClick={() => {
              setPin('');
              setError('');
            }}
          >
            C
          </button>
          <button
            type="button"
            disabled={busy || remainingSec > 0}
            onClick={() => pushDigit('0')}
          >
            0
          </button>
          <button
            type="button"
            className="keypad-back"
            disabled={busy || pin.length === 0}
            aria-label="Backspace"
            onClick={backspace}
          >
            ←
          </button>
        </div>

        <Button
          variant="primary"
          size="lg"
          block
          icon="unlock"
          disabled={busy || pin.length < MIN_PIN_LEN || remainingSec > 0}
          onClick={() => void submitPin(pin)}
        >
          {t('auth.unlock')}
        </Button>
      </div>
    </div>
  );
}
