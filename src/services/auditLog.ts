import { db, withoutDirtyTracking } from '@/db/db';

export type AuditAction =
  | 'auth.login'
  | 'auth.lock'
  | 'auth.unlock'
  | 'auth.unlock_failed'
  | 'auth.pin_change'
  | 'order.void'
  | 'order.refund'
  | 'shift.cash_out'
  | 'system.reset';

export interface AuditEntry {
  id: string;
  at: number;
  action: AuditAction;
  actorId?: string | null;
  actorName?: string | null;
  detail?: string;
}

const AUDIT_KV_KEY = 'security.audit';
const MAX_ENTRIES = 100;

export async function listAuditEntries(): Promise<AuditEntry[]> {
  const row = await db.kv.get(AUDIT_KV_KEY);
  const val = row?.value;
  return Array.isArray(val) ? (val as AuditEntry[]) : [];
}

export async function recordAudit(
  action: AuditAction,
  actor?: { id: string; name: string } | null,
  detail?: string,
): Promise<AuditEntry> {
  const entry: AuditEntry = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    at: Date.now(),
    action,
    actorId: actor?.id ?? null,
    actorName: actor?.name ?? null,
    ...(detail ? { detail } : {}),
  };
  await withoutDirtyTracking(async () => {
    const prev = await listAuditEntries();
    const next = [entry, ...prev].slice(0, MAX_ENTRIES);
    await db.kv.put({ key: AUDIT_KV_KEY, value: next });
  });
  return entry;
}

export async function clearAuditEntries(): Promise<void> {
  await withoutDirtyTracking(async () => {
    await db.kv.delete(AUDIT_KV_KEY);
  });
}
