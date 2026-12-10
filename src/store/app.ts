import { useMemo } from 'react';
import { create } from 'zustand';
import { liveQuery } from 'dexie';
import {
  clearDemoScenarioStorage,
  db,
  ensureDbOpen,
  getDemoScenario,
  isDemoMode,
  kvGet,
  kvSet,
  setDemoScenarioStorage,
  type DemoScenario,
} from '@/db/db';
import { loadOrInitSettings } from '@/db/seed/init';
import { hasPin } from '@/core/pin';
import { ensureFontsForLang } from '@/lib/fonts';
import { defaultSettings } from '@/db/defaults';
import { ensureLangDict, makeT, type TFunc } from '@/i18n';
import { formatAmount, formatMoney } from '@/core/money';
import type { BusinessType, Role, Settings, Shift, SidebarTone, User } from '@/db/types';
import { initCartDraft, useCart } from './cart';

const DEMO_CONFIG: Record<DemoScenario, { businessType: BusinessType; shopName: string }> = {
  'ja-retail': { businessType: 'retail', shopName: 'うりと商店' },
  'ja-cafe': { businessType: 'cafe', shopName: '喫茶うりと' },
  'ja-restaurant': { businessType: 'restaurant', shopName: 'うりと食堂' },
};

async function seedDemoScenario(scenario: DemoScenario): Promise<Settings> {
  const cfg = DEMO_CONFIG[scenario];
  const { seedWorkspace } = await import('@/db/seed');
  await Promise.all(db.tables.map((t) => t.clear()));
  useCart.getState().clear();
  return seedWorkspace({
    businessType: cfg.businessType,
    lang: 'ja',
    currency: 'JPY',
    shopName: cfg.shopName,
    ownerName: '店主',
    withSampleData: true,
    withSampleHistory: true,
  });
}

const LAST_USER_KEY = 'session.lastUserId';
/** ログアウト状態を示す予約値。リロード時に最初のスタッフへ自動ログインせず選択画面を出すために用いる。 */
const SIGNED_OUT = '__signed_out__';
const SESSION_LOCK_KEY = 'urito.locked';

function readLockedFlag(): boolean {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(SESSION_LOCK_KEY) === '1';
  } catch {
    return false;
  }
}

function writeLockedFlag(locked: boolean): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (locked) sessionStorage.setItem(SESSION_LOCK_KEY, '1');
    else sessionStorage.removeItem(SESSION_LOCK_KEY);
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export function canLockSession(user: User | null, users: User[]): boolean {
  if (!user) return false;
  if (hasPin(user)) return true;
  return users.some((u) => (u.role === 'owner' || u.role === 'manager') && hasPin(u));
}

export type SettingsPatch = Partial<Settings> | ((cur: Settings) => Partial<Settings>);

export interface AppState {
  ready: boolean;
  settings: Settings;
  users: User[];
  user: User | null;
  shift: Shift | null;
  /** Service Worker の新バージョン待機を検知したときに true になる。 */
  updateReady: boolean;
  demoScenario: DemoScenario | null;
  locked: boolean;

  init: () => Promise<void>;
  switchDemoScenario: (scenario: DemoScenario) => Promise<void>;
  resetDemo: () => Promise<void>;
  exitDemo: () => void;
  reloadSettings: () => Promise<void>;
  updateSettings: (patch: SettingsPatch) => Promise<void>;
  reloadUsers: () => Promise<void>;
  setUser: (user: User | null) => Promise<void>;
  signOut: () => Promise<void>;
  lockScreen: (reason?: 'manual' | 'idle') => boolean;
  unlockScreen: (overrideBy?: User) => void;
  reloadShift: () => Promise<void>;
  setUpdateReady: (v: boolean) => void;
}

let settingsSub: { unsubscribe: () => void } | null = null;

export const useApp = create<AppState>()((set, get) => ({
  ready: false,
  settings: defaultSettings(),
  users: [],
  user: null,
  shift: null,
  updateReady: false,
  demoScenario: null,
  locked: false,

  async init() {
    await ensureDbOpen();
    let settings = await loadOrInitSettings();
    const demoScenario = isDemoMode() ? (getDemoScenario() ?? 'ja-retail') : null;
    if (demoScenario && !settings.onboarded) {
      settings = await seedDemoScenario(demoScenario);
    }
    await ensureLangDict(settings.lang);
    await applyDomSettings(settings);

    settingsSub?.unsubscribe();
    settingsSub = liveQuery(() => db.settings.get('app')).subscribe({
      next: (fresh) => {
        if (!fresh) return;
        void ensureLangDict(fresh.lang).then(async () => {
          await applyDomSettings(fresh);
          set({ settings: fresh });
        });
      },
    });

    const users = await db.users.filter((u) => u.active).toArray();
    let user: User | null = null;
    if (demoScenario) {
      user = users.find((u) => u.role === 'owner') ?? users[0] ?? null;
    } else {
      const lastId = await kvGet<string>(LAST_USER_KEY);
      const signedOut = lastId === SIGNED_OUT && users.length > 1;
      if (lastId && !signedOut) user = users.find((u) => u.id === lastId) ?? null;
      // 自動ログインは安全な場合のみ（PIN未設定の単一アカウント等）
      if (!user && !signedOut && !settings.requireLogin) {
        const fallback = users.find((u) => u.role === 'owner') ?? users[0];
        if (fallback && !hasPin(fallback)) user = fallback;
      }
      if (user && hasPin(user) && settings.requireLogin) user = null;
    }
    const shift = user ? await findOpenShift(user.id) : null;
    const locked = Boolean(user && canLockSession(user, users) && readLockedFlag());
    set({ ready: true, settings, users, user, shift, demoScenario, locked });
    await initCartDraft();
    void import('@/db/migrations/background')
      .then(({ BACKGROUND_TASKS, runBackgroundMigrations }) => runBackgroundMigrations(BACKGROUND_TASKS))
      .then(() => get().reloadUsers())
      .catch(() => {});
  },

  async switchDemoScenario(scenario) {
    setDemoScenarioStorage(scenario);
    const settings = await seedDemoScenario(scenario);
    await ensureLangDict(settings.lang);
    await applyDomSettings(settings);
    const users = await db.users.filter((u) => u.active).toArray();
    const user = users.find((u) => u.role === 'owner') ?? users[0] ?? null;
    const shift = user ? await findOpenShift(user.id) : null;
    writeLockedFlag(false);
    set({ ready: true, settings, users, user, shift, demoScenario: scenario, locked: false });
  },

  async resetDemo() {
    const cur = get().demoScenario ?? getDemoScenario() ?? 'ja-retail';
    await get().switchDemoScenario(cur);
  },

  exitDemo() {
    clearDemoScenarioStorage();
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('demo');
      window.location.href = url.toString();
    }
  },

  async reloadSettings() {
    const settings = await loadOrInitSettings();
    await ensureLangDict(settings.lang);
    await applyDomSettings(settings);
    set({ settings });
  },

  async updateSettings(patch) {
    const next = await db.transaction('rw', db.settings, async () => {
      const cur = (await db.settings.get('app')) ?? get().settings;
      const partial = typeof patch === 'function' ? patch(cur) : patch;
      const mergedBackup = partial.backup ? { ...cur.backup, ...partial.backup } : cur.backup;
      const updated: Settings = {
        ...cur,
        ...partial,
        backup: mergedBackup,
        id: 'app',
        updatedAt: Date.now(),
      };
      await db.settings.put(updated);
      return updated;
    });
    await ensureLangDict(next.lang);
    await applyDomSettings(next);
    set({ settings: next });
  },

  async reloadUsers() {
    const users = (await db.users.toArray()).filter((u) => u.active);
    const current = get().user;
        // ロール・PIN変更が即座に反映されるようサインイン中ユーザーを再取得する
    const fresh = current ? (users.find((u) => u.id === current.id) ?? null) : null;
    set({ users, user: fresh });
  },

  async setUser(user) {
    await kvSet(LAST_USER_KEY, user?.id ?? '');
    const shift = user ? await findOpenShift(user.id) : null;
    writeLockedFlag(false);
    set({ user, shift, locked: false });
  },

  async signOut() {
    await kvSet(LAST_USER_KEY, SIGNED_OUT);
    writeLockedFlag(false);
    set({ user: null, shift: null, locked: false });
  },

  lockScreen(reason = 'manual') {
    const { user, users, locked } = get();
    if (!canLockSession(user, users)) return false;
    writeLockedFlag(true);
    if (!locked) {
      set({ locked: true });
      void import('@/services/auditLog').then(({ recordAudit }) =>
        recordAudit('auth.lock', user ? { id: user.id, name: user.name } : null, reason),
      );
    }
    return true;
  },

  unlockScreen(overrideBy) {
    const actor = overrideBy ?? get().user;
    writeLockedFlag(false);
    set({ locked: false });
    void import('@/services/auditLog').then(({ recordAudit }) =>
      recordAudit('auth.unlock', actor ? { id: actor.id, name: actor.name } : null),
    );
  },

  async reloadShift() {
    const user = get().user;
    set({ shift: user ? await findOpenShift(user.id) : null });
  },

  setUpdateReady(v) {
    set({ updateReady: v });
  },
}));

/** シフトの所有者判定。開設者本人または未開設状態の営業レジのみ利用継続を許可する。 */
export async function findOpenShift(userId: string): Promise<Shift | null> {
  const own = await db.shifts.where('status').equals('open').toArray();
  if (!own.length) return null;
  return own.find((s) => s.userId === userId) ?? own[0];
}

function isDefaultBrand(brandColor?: string, sidebarTone?: SidebarTone): boolean {
  return (!brandColor || brandColor.toLowerCase() === '#1d4ed8') && (!sidebarTone || sidebarTone === 'brand');
}

async function applyDomSettings(settings: Settings): Promise<void> {
  ensureFontsForLang(settings.lang);
  if (typeof document === 'undefined') return;
  document.documentElement.lang = settings.lang;
  if (isDefaultBrand(settings.brandColor, settings.sidebarTone)) {
    applyTheme(settings.theme);
    return;
  }
  document.documentElement.dataset.theme = settings.theme;
  const { applyBrandTheme } = await import('@/core/theme');
  applyBrandTheme(settings.brandColor, settings.theme, settings.sidebarTone);
}

export function applyTheme(
  theme: 'light' | 'dark',
  brandColor?: string,
  sidebarTone?: SidebarTone,
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = theme;
  if (isDefaultBrand(brandColor, sidebarTone)) {
    root.dataset.sidebar = 'brand';
    root.removeAttribute('style');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#090e1d' : '#0f1b47');
    return;
  }
  void import('@/core/theme').then(({ applyBrandTheme }) => {
    applyBrandTheme(brandColor, theme, sidebarTone);
  });
}

/* --------------------------------------------------------------- selectors */

export function useT(): TFunc {
  const lang = useApp((s) => s.settings.lang);
  return useMemo(() => makeT(lang), [lang]);
}

export interface MoneyFormatter {
  (minor: number): string;
  plain: (minor: number) => string;
}

export function useMoney(): MoneyFormatter {
  const currency = useApp((s) => s.settings.currency);
  const lang = useApp((s) => s.settings.lang);
  return useMemo(() => {
    const fn = ((minor: number) => formatMoney(minor, currency, lang)) as MoneyFormatter;
    return Object.assign(fn, {
      plain: (minor: number) => formatAmount(minor, currency, lang),
    });
  }, [currency, lang]);
}

export function useLang() {
  return useApp((s) => s.settings.lang);
}

/* ------------------------------------------------------------- permissions */

export type Permission =
  | 'sell'
  | 'viewAllOrders'
  | 'voidOrder'
  | 'refund'
  | 'manageProducts'
  | 'manageInventory'
  | 'managePurchases'
  | 'manageCustomers'
  | 'viewReports'
  | 'manageStaff'
  | 'manageSettings'
  | 'manageBackup'
  | 'deleteData';

const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  owner: [
    'sell', 'viewAllOrders', 'voidOrder', 'refund', 'manageProducts', 'manageInventory',
    'managePurchases', 'manageCustomers', 'viewReports', 'manageStaff', 'manageSettings',
    'manageBackup', 'deleteData',
  ],
  manager: [
    'sell', 'viewAllOrders', 'voidOrder', 'refund', 'manageProducts', 'manageInventory',
    'managePurchases', 'manageCustomers', 'viewReports', 'manageBackup',
  ],
  cashier: ['sell', 'manageCustomers'],
};

/** 各画面ルートに必要なアクセス権限の対応表。 */
export const ROUTE_PERMISSION: Record<string, Permission> = {
  '': 'sell',
  pos: 'sell',
  tables: 'sell',
  orders: 'sell',
  shifts: 'sell',
  customers: 'manageCustomers',
  products: 'manageProducts',
  labels: 'manageProducts',
  promotions: 'manageProducts',
  inventory: 'manageInventory',
  purchases: 'managePurchases',
  suppliers: 'managePurchases',
  expenses: 'viewReports',
  reports: 'viewReports',
  users: 'manageStaff',
  backup: 'manageBackup',
  settings: 'manageSettings',
  roadmap: 'sell',
};

export function can(user: User | null, permission: Permission): boolean {
  if (!user) return false;
  return ROLE_PERMISSIONS[user.role]?.includes(permission) ?? false;
}

export function useCan(permission: Permission): boolean {
  const user = useApp((s) => s.user);
  return can(user, permission);
}
