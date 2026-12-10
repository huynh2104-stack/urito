import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db/db';
import { clearAuditEntries, listAuditEntries, recordAudit } from './auditLog';

describe('auditLog service', () => {
  beforeEach(async () => {
    await db.kv.clear();
  });

  it('records and lists audit entries in newest-first order', async () => {
    await recordAudit('auth.lock', { id: 'u1', name: 'Owner' }, 'manual');
    await recordAudit('order.void', { id: 'u1', name: 'Owner' }, '#001');

    const entries = await listAuditEntries();
    expect(entries).toHaveLength(2);
    expect(entries[0].action).toBe('order.void');
    expect(entries[0].detail).toBe('#001');
    expect(entries[1].action).toBe('auth.lock');
  });

  it('caps stored history at 100 entries (ring buffer)', async () => {
    for (let i = 0; i < 108; i++) {
      await recordAudit('auth.unlock', { id: 'u1', name: 'Owner' }, `e-${i}`);
    }
    const entries = await listAuditEntries();
    expect(entries).toHaveLength(100);
    expect(entries[0].detail).toBe('e-107');
    expect(entries[99].detail).toBe('e-8');
  });

  it('does not mark db dirty tracking and clears cleanly', async () => {
    await recordAudit('system.reset', null, 'wipe');
    const dirtyRow = await db.kv.get('sync.dirty');
    expect(dirtyRow).toBeUndefined();
    await clearAuditEntries();
    expect(await listAuditEntries()).toEqual([]);
  });
});
