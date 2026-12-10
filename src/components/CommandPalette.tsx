import { useMemo, useState } from 'react';
import { Icon, type IconName } from './Icon';
import { Modal, SearchInput, isCommitEnter } from './ui';
import { navigate } from '@/router';
import { can, canLockSession, useApp, useT, type Permission } from '@/store/app';
import type { TranslationKey } from '@/i18n';
import type { BusinessType, Lang } from '@/db/types';

interface PaletteRoute {
  path: string;
  labelKey: TranslationKey;
  icon: IconName;
  permission: Permission;
  onlyFor?: BusinessType[];
}

const ROUTES: PaletteRoute[] = [
  { path: '/', labelKey: 'nav.dashboard', icon: 'dashboard', permission: 'sell' },
  { path: '/pos', labelKey: 'nav.pos', icon: 'pos', permission: 'sell' },
  { path: '/tables', labelKey: 'nav.tables', icon: 'table', permission: 'sell', onlyFor: ['cafe', 'restaurant'] },
  { path: '/orders', labelKey: 'nav.orders', icon: 'receipt', permission: 'sell' },
  { path: '/shifts', labelKey: 'nav.shifts', icon: 'clock', permission: 'sell' },
  { path: '/customers', labelKey: 'nav.customers', icon: 'users', permission: 'manageCustomers' },
  { path: '/products', labelKey: 'nav.products', icon: 'box', permission: 'manageProducts' },
  { path: '/inventory', labelKey: 'nav.inventory', icon: 'warehouse', permission: 'manageInventory' },
  { path: '/purchases', labelKey: 'nav.purchases', icon: 'truck', permission: 'managePurchases' },
  { path: '/suppliers', labelKey: 'nav.suppliers', icon: 'store', permission: 'managePurchases' },
  { path: '/promotions', labelKey: 'nav.promotions', icon: 'tag', permission: 'manageProducts' },
  { path: '/expenses', labelKey: 'nav.expenses', icon: 'wallet', permission: 'viewReports' },
  { path: '/reports', labelKey: 'nav.reports', icon: 'chart', permission: 'viewReports' },
  { path: '/users', labelKey: 'nav.users', icon: 'user', permission: 'manageStaff' },
  { path: '/backup', labelKey: 'nav.backup', icon: 'cloud', permission: 'manageBackup' },
  { path: '/settings', labelKey: 'nav.settings', icon: 'settings', permission: 'manageSettings' },
  { path: '/roadmap', labelKey: 'nav.roadmap', icon: 'list', permission: 'sell' },
];

interface PaletteAction {
  id: string;
  label: string;
  meta?: string;
  icon: IconName;
  run: () => void;
}

/** キーボード中心のクイックジャンプ・設定切替パレット（Ctrl/Cmd+K）。 */
export function CommandPalette({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { settings, user, users, updateSettings, lockScreen } = useApp();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const actions = useMemo<PaletteAction[]>(() => {
    const navs: PaletteAction[] = ROUTES.filter(
      (r) => can(user, r.permission) && (!r.onlyFor || r.onlyFor.includes(settings.businessType)),
    ).map((r) => ({
      id: `nav:${r.path}`,
      label: t(r.labelKey),
      meta: r.path,
      icon: r.icon,
      run: () => {
        navigate(r.path);
        onClose();
      },
    }));

    const themeAction: PaletteAction = {
      id: 'act:theme',
      label: t(settings.theme === 'dark' ? 'set.themeLight' : 'set.themeDark'),
      icon: settings.theme === 'dark' ? 'sun' : 'moon',
      run: () => {
        void updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' });
        onClose();
      },
    };

    const langActions: PaletteAction[] = (
      [
        { code: 'ja', label: '日本語 (JA)' },
        { code: 'vi', label: 'Tiếng Việt (VI)' },
        { code: 'en', label: 'English (EN)' },
      ] as { code: Lang; label: string }[]
    )
      .filter((l) => l.code !== settings.lang)
      .map((l) => ({
        id: `lang:${l.code}`,
        label: l.label,
        icon: 'settings',
        run: () => {
          void updateSettings({ lang: l.code });
          onClose();
        },
      }));

    const lockAction: PaletteAction[] = canLockSession(user, users)
      ? [
          {
            id: 'act:lock',
            label: t('sec.lockNow'),
            meta: 'Alt+L',
            icon: 'lock',
            run: () => {
              onClose();
              lockScreen('manual');
            },
          },
        ]
      : [];

    return [...navs, ...lockAction, themeAction, ...langActions];
  }, [user, users, settings.businessType, settings.theme, settings.lang, t, updateSettings, lockScreen, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) => a.label.toLowerCase().includes(q) || (a.meta && a.meta.toLowerCase().includes(q)),
    );
  }, [actions, query]);

  const clamped = Math.min(active, Math.max(0, filtered.length - 1));

  return (
    <Modal open onClose={onClose} size="sm" title={t('common.search')}>
      <div className="col gap-12">
        <SearchInput
          value={query}
          onChange={(v) => {
            setQuery(v);
            setActive(0);
          }}
          placeholder={t('common.searchPlaceholder')}
          initialFocus
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((i) => (filtered.length ? (i + 1) % filtered.length : 0));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
            } else if (isCommitEnter(e) && filtered[clamped]) {
              e.preventDefault();
              filtered[clamped].run();
            }
          }}
        />
        <div className="cmd-list" role="listbox" aria-label={t('common.search')}>
          {filtered.length === 0 ? (
            <div className="empty small">{t('common.noResults')}</div>
          ) : (
            filtered.map((a, idx) => (
              <button
                key={a.id}
                type="button"
                role="option"
                aria-selected={idx === clamped}
                className={`cmd-item ${idx === clamped ? 'active' : ''}`}
                onMouseEnter={() => setActive(idx)}
                onClick={a.run}
              >
                <Icon name={a.icon} size={16} />
                <span className="grow strong">{a.label}</span>
                {a.meta && <span className="tiny dim mono">{a.meta}</span>}
              </button>
            ))
          )}
        </div>
      </div>
    </Modal>
  );
}
