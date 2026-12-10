import { useEffect, useState } from 'react';
import {
  Button,
  Field,
  Input,
  Modal,
  MoneyInput,
  NumberInput,
  Select,
  SwitchRow,
  Tabs,
  Textarea,
} from '@/components/ui';
import { db, BACKUP_TABLES, type BackupTable } from '@/db/db';
import { getDeviceNo, peekSeq, setDeviceNo, setSeq } from '@/db/seq';
import { DEFAULT_BRAND_COLOR, deriveBrandTokens, isValidHex } from '@/core/theme';
import { formatDateTime } from '@/core/date';
import { hashPin, hasPin } from '@/core/pin';
import { BRAND_PRESETS } from './brandPresets';
import { PinVerifyModal } from '@/components/PinVerifyModal';
import { clearAuditEntries, listAuditEntries, recordAudit, type AuditEntry } from '@/services/auditLog';
import { CURRENCIES } from '@/core/money';
import { LANGUAGES } from '@/i18n';
import { APP_VERSION } from '@/version';
import { canLockSession, useApp, useT } from '@/store/app';
import { toast } from '@/store/ui';
import { estimateStorage } from '@/services/backup';
import { Receipt } from '@/print/Receipt';
import { sampleOrder } from './sampleOrder';
import { shrinkImage } from '@/lib/image';
import type { BusinessType, CurrencyCode, Lang, Settings, SidebarTone, TaxMode, TaxRounding } from '@/db/types';

type TabKey = 'shop' | 'pricing' | 'receipt' | 'security' | 'system';

export function SettingsPage() {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const user = useApp((s) => s.user);
  const users = useApp((s) => s.users);
  const updateSettings = useApp((s) => s.updateSettings);
  const reloadUsers = useApp((s) => s.reloadUsers);
  const lockScreen = useApp((s) => s.lockScreen);
  const init = useApp((s) => s.init);

  const [tab, setTab] = useState<TabKey>('shop');
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetPinOpen, setResetPinOpen] = useState(false);
  const [auditPinAction, setAuditPinAction] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [deviceNo, setDeviceNoState] = useState('');
  const [orderSeq, setOrderSeq] = useState(1);
  const [hexDraft, setHexDraft] = useState<string | null>(null);
  const [quickPin, setQuickPin] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);

  useEffect(() => {
    if (tab !== 'security') return;
    void listAuditEntries().then(setAuditEntries);
  }, [tab]);

  useEffect(() => {
    void estimateStorage().then(setStorage);
    void getDeviceNo().then(setDeviceNoState);
    void peekSeq('order').then((n) => setOrderSeq(n + 1));
  }, []);

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => void updateSettings({ [key]: value });

  const uploadLogo = async (file: File) => {
    const dataUrl = await shrinkImage(file, 320, 'image/png');
    void updateSettings({ logo: dataUrl });
    toast.success(t('common.saved'));
  };

  const clearDemo = async () => {
    await db.transaction(
      'rw',
      [
        db.products,
        db.categories,
        db.modifierGroups,
        db.customers,
        db.orders,
        db.stockMovements,
        db.purchases,
        db.suppliers,
      ],
      async () => {
        await Promise.all([
          db.products.clear(),
          db.categories.clear(),
          db.modifierGroups.clear(),
          db.customers.clear(),
          db.orders.clear(),
          db.stockMovements.clear(),
          db.purchases.clear(),
          db.suppliers.clear(),
        ]);
      },
    );
    toast.success(t('common.deleted'));
  };

  const resetAll = async () => {
    await recordAudit('system.reset', user ? { id: user.id, name: user.name } : null);
    for (const name of BACKUP_TABLES) {
      await (db as unknown as Record<BackupTable, { clear: () => Promise<void> }>)[name].clear();
    }
    await db.kv.clear();
    setResetOpen(false);
    toast.success(t('set.resetDone'));
    await init();
    window.location.reload();
  };

  const pinUsersCount = users.filter(hasPin).length;
  const lockable = canLockSession(user, users);
  const needsPinGuard = Boolean(settings.requirePinSensitive && lockable);
  const brandTokens = deriveBrandTokens(
    settings.brandColor,
    settings.theme,
    settings.sidebarTone ?? 'brand',
  );
  const hexDisplay = hexDraft ?? (settings.brandColor || DEFAULT_BRAND_COLOR);
  const hexValid = isValidHex(hexDisplay);

  const saveQuickPin = async () => {
    const clean = quickPin.replace(/\D/g, '');
    if (!/^\d{4,6}$/.test(clean) || !user) {
      toast.warning(t('sec.pinFormatHint'));
      return;
    }
    setPinBusy(true);
    try {
      const { hash, salt } = await hashPin(clean);
      await db.users.update(user.id, { pinHash: hash, pinSalt: salt });
      await reloadUsers();
      await recordAudit('auth.pin_change', { id: user.id, name: user.name });
      setQuickPin('');
      toast.success(t('sec.pinSaved'));
      if (tab === 'security') setAuditEntries(await listAuditEntries());
    } finally {
      setPinBusy(false);
    }
  };

  return (
    <div className="page page-narrow">
      <div className="page-head">
        <div>
          <div className="page-title">{t('set.title')}</div>
          <div className="page-sub">
            {t('set.version')} {APP_VERSION}
          </div>
        </div>
      </div>

      <Tabs
        tabs={[
          { key: 'shop' as const, label: t('set.shopInfo') },
          { key: 'pricing' as const, label: t('set.pricing') },
          { key: 'receipt' as const, label: t('set.receipt') },
          { key: 'security' as const, label: t('sec.tab') },
          { key: 'system' as const, label: t('nav.groupSystem') },
        ]}
        value={tab}
        onChange={setTab}
      />

      <div className="mt-16 col gap-16">
        {tab === 'shop' && (
          <div className="card card-body col gap-12">
            <Field label={t('set.shopName')} required>
              <Input value={settings.shopName} onChange={(e) => set('shopName', e.target.value)} />
            </Field>
            <div className="grid grid-2">
              <Field label={t('common.phone')}>
                <Input value={settings.shopPhone} onChange={(e) => set('shopPhone', e.target.value)} />
              </Field>
              <Field
                label={t('set.taxCode')}
                hint={settings.lang === 'ja' ? t('set.taxCodeHint') : undefined}
                error={
                  settings.lang === 'ja' && settings.taxCode.trim() !== '' && !/^T\d{13}$/.test(settings.taxCode.trim())
                    ? t('set.taxCodeInvalid')
                    : undefined
                }
              >
                <Input value={settings.taxCode} onChange={(e) => set('taxCode', e.target.value)} />
              </Field>
            </div>
            <Field label={t('common.address')}>
              <Input value={settings.shopAddress} onChange={(e) => set('shopAddress', e.target.value)} />
            </Field>
            <Field label={t('set.businessType')}>
              <Select
                value={settings.businessType}
                onChange={(e) => set('businessType', e.target.value as BusinessType)}
              >
                <option value="retail">{t('onboarding.retail')}</option>
                <option value="cafe">{t('onboarding.cafe')}</option>
                <option value="restaurant">{t('onboarding.restaurant')}</option>
              </Select>
            </Field>
            <Field label={t('set.logo')}>
              <div className="row gap-12">
                {settings.logo && (
                  <img
                    src={settings.logo}
                    alt=""
                    style={{ height: 56, borderRadius: 8, border: '1px solid var(--c-border)' }}
                  />
                )}
                <input
                  type="file"
                  accept="image/*"
                  aria-label={t('set.uploadLogo')}
                  className="input"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void uploadLogo(file);
                  }}
                />
                {settings.logo && (
                  <Button variant="ghost" icon="trash" onClick={() => set('logo', '')}>
                    {t('set.removeLogo')}
                  </Button>
                )}
              </div>
            </Field>

            <div className="divider" />

            <div className="grid grid-3">
              <Field label={t('set.language')}>
                <Select
                  value={settings.lang}
                  onChange={(e) => {
                    const nextLang = e.target.value as Lang;
                    void updateSettings({ lang: nextLang, weekStartsOn: nextLang === 'ja' ? 0 : 1 });
                  }}
                >
                  {LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('set.weekStartsOn')}>
                <Select
                  value={String(settings.weekStartsOn ?? (settings.lang === 'ja' ? 0 : 1))}
                  onChange={(e) => set('weekStartsOn', Number(e.target.value) === 0 ? 0 : 1)}
                >
                  <option value="0">{t('set.weekSunday')}</option>
                  <option value="1">{t('set.weekMonday')}</option>
                </Select>
              </Field>
              <Field label={t('set.theme')}>
                <Select value={settings.theme} onChange={(e) => set('theme', e.target.value as 'light' | 'dark')}>
                  <option value="light">{t('set.themeLight')}</option>
                  <option value="dark">{t('set.themeDark')}</option>
                </Select>
              </Field>
            </div>

            <div className="divider" />

            <div className="col gap-12">
              <div>
                <div className="card-title">{t('brand.section')}</div>
                <p className="hint mt-4">{t('brand.sectionHint')}</p>
              </div>

              <div className="col gap-8">
                <span className="label">{t('brand.colorLabel')}</span>
                <div className="brand-swatches">
                  {BRAND_PRESETS.map((p) => {
                    const active = (settings.brandColor || DEFAULT_BRAND_COLOR).toLowerCase() === p.hex.toLowerCase();
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className={`brand-swatch ${active ? 'is-active' : ''}`}
                        aria-pressed={active}
                        onClick={() => {
                          setHexDraft(null);
                          set('brandColor', p.hex);
                        }}
                      >
                        <span className="brand-swatch-dot" style={{ background: p.hex }} />
                        <span>{t(p.labelKey as Parameters<typeof t>[0])}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="row gap-12 wrap" style={{ alignItems: 'flex-end' }}>
                <Field
                  label={t('brand.customHex')}
                  error={hexValid ? undefined : t('brand.invalidHex')}
                >
                  <div className="row gap-8">
                    <input
                      type="color"
                      className="brand-color-native"
                      aria-label={t('brand.colorLabel')}
                      value={brandTokens.source}
                      onChange={(e) => {
                        setHexDraft(null);
                        set('brandColor', e.target.value);
                      }}
                    />
                    <Input
                      className="brand-hex-input"
                      value={hexDisplay}
                      maxLength={7}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (isValidHex(val)) {
                          setHexDraft(null);
                          set('brandColor', val);
                        } else {
                          setHexDraft(val);
                        }
                      }}
                      onBlur={() => setHexDraft(null)}
                    />
                  </div>
                </Field>

                <Field label={t('brand.sidebarTone')}>
                  <Select
                    value={settings.sidebarTone ?? 'brand'}
                    onChange={(e) => set('sidebarTone', e.target.value as SidebarTone)}
                  >
                    <option value="brand">{t('brand.sidebarBrand')}</option>
                    <option value="dark">{t('brand.sidebarDark')}</option>
                    <option value="light">{t('brand.sidebarLight')}</option>
                  </Select>
                </Field>

                <Button
                  size="sm"
                  onClick={() => {
                    setHexDraft(null);
                    void updateSettings({ brandColor: DEFAULT_BRAND_COLOR, sidebarTone: 'brand' });
                  }}
                >
                  {t('brand.resetColor')}
                </Button>
              </div>

              <div className="brand-preview">
                <div className="row gap-8 wrap">
                  <Button variant="primary" size="sm">
                    {t('brand.previewBtn')}
                  </Button>
                  <span className="badge badge-info">{t('brand.previewBadge')}</span>
                </div>
                <span className="small muted">
                  {t('brand.contrastOk', {
                    text: brandTokens.contrastOnSurface,
                    btn: brandTokens.contrastOnBrand,
                  })}
                </span>
              </div>
            </div>
          </div>
        )}

        {tab === 'pricing' && (
          <div className="card card-body col gap-12">
            <div className="grid grid-2">
              <Field label={t('set.currency')}>
                <Select
                  value={settings.currency}
                  onChange={(e) => {
                    const currency = e.target.value as CurrencyCode;
                    void updateSettings({ currency, roundTo: CURRENCIES[currency].defaultRoundTo });
                  }}
                >
                  {(Object.keys(CURRENCIES) as CurrencyCode[]).map((c) => (
                    <option key={c} value={c}>
                      {c} ({CURRENCIES[c].symbol})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('set.roundTo')} hint={t('set.roundOff')}>
                <MoneyInput value={settings.roundTo} onChange={(v) => set('roundTo', v)} />
              </Field>
            </div>

            <div className="divider" />

            <Field label={t('set.exchangeRates')} hint={t('set.exchangeRatesHint')}>
              <div className="grid grid-2 mt-4">
                {(['JPY', 'USD', 'VND'] as CurrencyCode[])
                  .filter((c) => c !== settings.currency)
                  .map((c) => (
                    <Field key={c} label={t('set.ratePerUnit', { base: settings.currency, target: c })}>
                      <NumberInput
                        value={settings.exchangeRates?.[c] ?? 0}
                        min={0}
                        step={0.01}
                        onChange={(v) => {
                          const next = { ...(settings.exchangeRates ?? {}) };
                          if (v > 0) next[c] = v;
                          else delete next[c];
                          set('exchangeRates', next);
                        }}
                      />
                    </Field>
                  ))}
              </div>
            </Field>

            <Field label={t('set.taxMode')}>
              <Select value={settings.taxMode} onChange={(e) => set('taxMode', e.target.value as TaxMode)}>
                <option value="none">{t('set.taxNone')}</option>
                <option value="inclusive">{t('set.taxInclusive')}</option>
                <option value="exclusive">{t('set.taxExclusive')}</option>
              </Select>
            </Field>

            {settings.taxMode !== 'none' && (
              <>
                <div className="grid grid-3">
                  <Field label={t('tax.standardRate')}>
                    <NumberInput
                      value={(settings.taxRates?.standard ?? settings.taxRate * 100) / 100}
                      onChange={(v) => {
                        const bp = Math.max(0, Math.round(v * 100));
                        void updateSettings({
                          taxRate: v,
                          taxRates: { standard: bp, reduced: settings.taxRates?.reduced ?? 800 },
                        });
                      }}
                      min={0}
                      max={99}
                      step={0.1}
                    />
                  </Field>
                  <Field label={t('tax.reducedRate')}>
                    <NumberInput
                      value={(settings.taxRates?.reduced ?? 800) / 100}
                      onChange={(v) => {
                        const bp = Math.max(0, Math.round(v * 100));
                        void updateSettings({
                          taxRates: { standard: settings.taxRates?.standard ?? 1000, reduced: bp },
                        });
                      }}
                      min={0}
                      max={99}
                      step={0.1}
                    />
                  </Field>
                  <Field label={t('tax.rounding')}>
                    <Select
                      value={settings.taxRounding ?? 'floor'}
                      onChange={(e) => set('taxRounding', e.target.value as TaxRounding)}
                    >
                      <option value="floor">{t('tax.roundFloor')}</option>
                      <option value="round">{t('tax.roundRound')}</option>
                      <option value="ceil">{t('tax.roundCeil')}</option>
                    </Select>
                  </Field>
                </div>
                <SwitchRow
                  label={t('tax.eatInRule')}
                  hint={t('tax.eatInRuleHint')}
                  checked={!!settings.eatInRule}
                  onChange={(v) => set('eatInRule', v)}
                />
              </>
            )}

            <Field label={t('set.serviceCharge')}>
              <NumberInput
                value={settings.serviceChargeRate}
                onChange={(v) => set('serviceChargeRate', v)}
                min={0}
                max={50}
              />
            </Field>

            <div className="divider" />

            <SwitchRow
              label={t('set.loyaltyEnabled')}
              checked={settings.loyaltyEnabled}
              onChange={(v) => set('loyaltyEnabled', v)}
            />
            {settings.loyaltyEnabled && (
              <div className="grid grid-2">
                <Field label={t('set.loyaltyEarnPer')}>
                  <MoneyInput value={settings.loyaltyEarnPer} onChange={(v) => set('loyaltyEarnPer', v)} />
                </Field>
                <Field label={t('set.loyaltyPointValue')}>
                  <MoneyInput value={settings.loyaltyPointValue} onChange={(v) => set('loyaltyPointValue', v)} />
                </Field>
              </div>
            )}

            <div className="divider" />

            <SwitchRow
              label={t('set.negativeStock')}
              checked={settings.negativeStock}
              onChange={(v) => set('negativeStock', v)}
            />
          </div>
        )}

        {tab === 'receipt' && (
          <div className="grid grid-2" style={{ alignItems: 'start' }}>
            <div className="card card-body col gap-12">
              <Field label={t('set.receiptWidth')}>
                <Select
                  value={String(settings.receiptWidth)}
                  onChange={(e) => set('receiptWidth', Number(e.target.value) as 58 | 80)}
                >
                  <option value="58">58 mm</option>
                  <option value="80">80 mm</option>
                </Select>
              </Field>
              <Field label={t('set.receiptFooter')}>
                <Textarea
                  value={settings.receiptFooter}
                  placeholder={t('set.receiptFooterPlaceholder')}
                  onChange={(e) => set('receiptFooter', e.target.value)}
                />
              </Field>
              <Field label={t('set.bankInfo')}>
                <Textarea
                  value={settings.bankInfo}
                  placeholder={t('set.bankInfoPlaceholder')}
                  onChange={(e) => set('bankInfo', e.target.value)}
                />
              </Field>
              <SwitchRow
                label={t('set.receiptShowLogo')}
                checked={settings.receiptShowLogo}
                onChange={(v) => set('receiptShowLogo', v)}
              />
              <SwitchRow
                label={t('set.printAfterPay')}
                checked={settings.printAfterPay}
                onChange={(v) => set('printAfterPay', v)}
              />
              <div className="divider" />
              <div className="grid grid-3">
                <Field label={t('set.orderPrefix')}>
                  <Input value={settings.orderPrefix} onChange={(e) => set('orderPrefix', e.target.value)} />
                </Field>
                <Field label={t('set.deviceNo')}>
                  <Input
                    value={deviceNo}
                    maxLength={4}
                    onChange={(e) => setDeviceNoState(e.target.value.toUpperCase())}
                    onBlur={() => void setDeviceNo(deviceNo).then(setDeviceNoState)}
                  />
                </Field>
                <Field label={t('set.nextOrderNo')}>
                  <NumberInput
                    value={orderSeq}
                    onChange={(v) => {
                      const next = Math.max(1, v);
                      setOrderSeq(next);
                      void setSeq('order', next - 1);
                      set('nextOrderNo', next);
                    }}
                    min={1}
                  />
                </Field>
              </div>
              <Button icon="eye" onClick={() => setPreviewOpen(true)}>
                {t('set.previewReceipt')}
              </Button>
            </div>

            <div className="card card-body">
              <div className="card-title mb-12">{t('set.previewReceipt')}</div>
              <Receipt order={sampleOrder(settings)} preview />
            </div>
          </div>
        )}

        {tab === 'security' && (
          <div className="col gap-16">
            <div className="card card-body col gap-12">
              <div className="row between wrap gap-8">
                <div>
                  <div className="card-title">{t('sec.quickPinTitle')}</div>
                  <p className="hint mt-4">
                    {pinUsersCount > 0
                      ? t('sec.quickPinActive', { n: pinUsersCount })
                      : t('sec.quickPinHint')}
                  </p>
                </div>
                {lockable && (
                  <Button icon="lock" size="sm" onClick={() => lockScreen('manual')}>
                    {t('sec.lockNow')}
                  </Button>
                )}
              </div>

              <div className="row gap-8 wrap" style={{ alignItems: 'flex-end' }}>
                <Field label={t('sec.pinNew')} hint={t('sec.pinFormatHint')}>
                  <Input
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    value={quickPin}
                    onChange={(e) => setQuickPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  />
                </Field>
                <Button
                  variant="primary"
                  disabled={pinBusy || !/^\d{4,6}$/.test(quickPin)}
                  onClick={() => void saveQuickPin()}
                >
                  {t('common.save')}
                </Button>
              </div>

              <div className="divider" />

              <Field label={t('sec.idleLock')} hint={t('sec.idleLockHint')}>
                <Select
                  value={String(settings.idleLockMin ?? 0)}
                  onChange={(e) => set('idleLockMin', Number(e.target.value))}
                >
                  <option value="0">{t('sec.idleOff')}</option>
                  {[1, 3, 5, 10, 15].map((m) => (
                    <option key={m} value={m}>
                      {t('sec.idleMin', { n: m })}
                    </option>
                  ))}
                </Select>
              </Field>

              <SwitchRow
                label={t('set.requireLogin')}
                checked={settings.requireLogin}
                onChange={(v) => set('requireLogin', v)}
              />

              <SwitchRow
                label={t('sec.requirePinSensitive')}
                hint={t('sec.requirePinSensitiveHint')}
                checked={Boolean(settings.requirePinSensitive)}
                onChange={(v) => set('requirePinSensitive', v)}
              />
            </div>

            <div className="card card-body col gap-12">
              <div className="row between wrap gap-8">
                <div>
                  <div className="card-title">{t('sec.auditTitle')}</div>
                  <p className="hint mt-4">{t('sec.auditHint')}</p>
                </div>
                <div className="row gap-8">
                  <Button size="sm" icon="refresh" onClick={() => void listAuditEntries().then(setAuditEntries)}>
                    {t('common.refresh')}
                  </Button>
                  {auditEntries.length > 0 && (
                    <Button
                      size="sm"
                      onClick={() => {
                        if (needsPinGuard) {
                          setAuditPinAction(true);
                        } else {
                          void clearAuditEntries().then(() => setAuditEntries([]));
                        }
                      }}
                    >
                      {t('sec.auditClear')}
                    </Button>
                  )}
                </div>
              </div>

              {auditEntries.length === 0 ? (
                <p className="muted small">{t('sec.auditEmpty')}</p>
              ) : (
                <div className="audit-list">
                  {auditEntries.slice(0, 25).map((e) => (
                    <div key={e.id} className="audit-row">
                      <div>
                        <span className="strong">
                          {t(`sec.act.${e.action}` as Parameters<typeof t>[0])}
                        </span>
                        {e.actorName && <span className="muted"> · {e.actorName}</span>}
                        {e.detail && <span className="muted"> ({e.detail})</span>}
                      </div>
                      <span className="muted mono">{formatDateTime(e.at, settings.lang)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'system' && (
          <>
            <div className="card card-body">
              <div className="card-title mb-12">{t('set.about')}</div>
              <div className="row between small">
                <span className="muted">{t('set.version')}</span>
                <span className="mono">{APP_VERSION}</span>
              </div>
              {storage && (
                <div className="row between small mt-4">
                  <span className="muted">{t('set.storageUsed')}</span>
                  <span className="num">
                    {(storage.usage / 1024 / 1024).toFixed(1)} MB
                    {storage.quota ? ` / ${(storage.quota / 1024 / 1024 / 1024).toFixed(1)} GB` : ''}
                  </span>
                </div>
              )}
              <div className="callout mt-12">{t('onboarding.privacy')}</div>
            </div>

            <div className="card card-body" style={{ borderColor: 'var(--c-danger)' }}>
              <div className="card-title text-danger mb-12">{t('set.danger')}</div>

              <div className="row between wrap gap-8" style={{ padding: '8px 0' }}>
                <div>
                  <div style={{ fontWeight: 600 }}>{t('set.clearDemo')}</div>
                  <div className="hint">{t('set.clearDemoDesc')}</div>
                </div>
                <Button onClick={() => void clearDemo()}>{t('common.delete')}</Button>
              </div>

              <div className="divider" />

              <div className="row between wrap gap-8" style={{ padding: '8px 0' }}>
                <div>
                  <div style={{ fontWeight: 600 }}>{t('set.resetAll')}</div>
                  <div className="hint">{t('set.resetAllDesc')}</div>
                </div>
                <Button variant="danger" onClick={() => setResetOpen(true)}>
                  {t('set.resetAll')}
                </Button>
              </div>
            </div>
          </>
        )}
      </div>

      <Modal open={previewOpen} onClose={() => setPreviewOpen(false)} size="sm" title={t('set.previewReceipt')}>
        <Receipt order={sampleOrder(settings)} preview />
      </Modal>

      {resetOpen && (
        <ResetModal
          onClose={() => setResetOpen(false)}
          onConfirm={() => {
            if (needsPinGuard) {
              setResetOpen(false);
              setResetPinOpen(true);
            } else {
              void resetAll();
            }
          }}
        />
      )}

      <PinVerifyModal
        open={resetPinOpen}
        title={t('sec.verifyTitle')}
        hint={t('set.resetAll')}
        onClose={() => setResetPinOpen(false)}
        onVerified={() => resetAll()}
      />

      <PinVerifyModal
        open={auditPinAction}
        title={t('sec.verifyTitle')}
        hint={t('sec.auditClear')}
        onClose={() => setAuditPinAction(false)}
        onVerified={async () => {
          await clearAuditEntries();
          setAuditEntries([]);
        }}
      />
    </div>
  );
}

function ResetModal({ onClose, onConfirm }: { onClose: () => void; onConfirm: () => void }) {
  const t = useT();
  const keyword = t('set.resetKeyword');
  const [value, setValue] = useState('');
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={t('set.resetAll')}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="danger" disabled={value.trim().toUpperCase() !== keyword} onClick={onConfirm}>
            {t('common.confirm')}
          </Button>
        </>
      }
    >
      <div className="callout callout-danger mb-12">{t('set.resetAllDesc')}</div>
      <Field label={t('set.resetConfirm')}>
        <Input initialFocus value={value} onChange={(e) => setValue(e.target.value)} />
      </Field>
    </Modal>
  );
}
