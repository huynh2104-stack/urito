import { useEffect, useMemo, useState } from 'react';
import { hasPin, type LockoutRecord, nextLockout, verifyPin } from '@/core/pin';
import { kvGet, kvSet } from '@/db/db';
import type { User } from '@/db/types';
import { Button, Field, Input, Modal } from '@/components/ui';
import { recordAudit } from '@/services/auditLog';
import { useApp, useT } from '@/store/app';

const LOCK_KEY = (userId: string) => `auth.lockout.${userId}`;

export interface PinVerifyModalProps {
  open: boolean;
  title: string;
  hint?: string;
  onVerified: (verifier: User) => Promise<void> | void;
  onClose: () => void;
}

export function PinVerifyModal({ open, title, hint, onVerified, onClose }: PinVerifyModalProps) {
  const t = useT();
  const user = useApp((s) => s.user);
  const users = useApp((s) => s.users);

  const verifiers = useMemo<User[]>(() => {
    const out: User[] = [];
    if (user && hasPin(user)) out.push(user);
    for (const u of users) {
      if ((u.role === 'owner' || u.role === 'manager') && hasPin(u) && !out.some((x) => x.id === u.id)) {
        out.push(u);
      }
    }
    return out;
  }, [user, users]);

  const [selectedId, setSelectedId] = useState('');
  const target = useMemo(
    () => verifiers.find((v) => v.id === selectedId) ?? verifiers[0] ?? null,
    [selectedId, verifiers],
  );

  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [lockout, setLockout] = useState<LockoutRecord>({ fails: 0, until: 0 });
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!open || !target) return;
    let alive = true;
    void kvGet<LockoutRecord>(LOCK_KEY(target.id)).then((rec) => {
      if (alive) setLockout(rec ?? { fails: 0, until: 0 });
    });
    return () => {
      alive = false;
    };
  }, [open, target]);

  const handleClose = () => {
    setPin('');
    setError('');
    onClose();
  };

  const remainingSec = lockout.until > now ? Math.ceil((lockout.until - now) / 1000) : 0;

  useEffect(() => {
    if (!open || lockout.until <= Date.now()) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [open, lockout.until]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target || busy || remainingSec > 0) return;
    if (pin.length < 4) {
      setError(t('sec.pinFormatHint'));
      return;
    }
    setBusy(true);
    try {
      const ok = await verifyPin(pin, target);
      if (!ok) {
        const next = nextLockout(lockout, Date.now());
        await kvSet(LOCK_KEY(target.id), next);
        setLockout(next);
        setNow(Date.now());
        setPin('');
        setError(t('auth.wrongPin'));
        void recordAudit('auth.unlock_failed', { id: target.id, name: target.name }, title);
        return;
      }
      await kvSet(LOCK_KEY(target.id), { fails: 0, until: 0 });
      await onVerified(target);
      handleClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      size="sm"
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={handleClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="pin-verify-form"
            disabled={busy || !target || pin.length < 4 || remainingSec > 0}
          >
            {t('sec.verifyConfirm')}
          </Button>
        </>
      }
    >
      <form id="pin-verify-form" className="col gap-12" onSubmit={(e) => void handleSubmit(e)}>
        <p className="muted">{hint || t('sec.verifyHint')}</p>

        {verifiers.length > 1 && (
          <div className="row gap-6 wrap">
            {verifiers.map((v) => (
              <button
                key={v.id}
                type="button"
                className={`lock-candidate ${target?.id === v.id ? 'is-active' : ''}`}
                onClick={() => {
                  setSelectedId(v.id);
                  setPin('');
                  setError('');
                }}
              >
                <span className="avatar" style={{ background: v.color, width: 20, height: 20, fontSize: 10 }}>
                  {v.name.trim().slice(0, 1).toUpperCase()}
                </span>
                <span>{v.name}</span>
              </button>
            ))}
          </div>
        )}

        <Field label={target ? `${t('auth.enterPin')} (${target.name})` : t('auth.enterPin')}>
          <Input
            type="password"
            inputMode="numeric"
            maxLength={6}
            value={pin}
            initialFocus
            onChange={(e) => {
              setPin(e.target.value.replace(/\D/g, '').slice(0, 6));
              setError('');
            }}
          />
        </Field>

        {remainingSec > 0 ? (
          <p className="err" role="alert">
            {t('auth.lockedOut', { sec: remainingSec })}
          </p>
        ) : error ? (
          <p className="err" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
