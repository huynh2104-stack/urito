import { useEffect, useState } from 'react';
import {
  Button,
  Checkbox,
  ColorPicker,
  Field,
  Input,
  Modal,
  MoneyInput,
  NumberInput,
  Select,
} from '@/components/ui';
import { db } from '@/db/db';
import { nextSeq } from '@/db/seq';
import { newId } from '@/core/id';
import { convertByRate, formatAmount } from '@/core/money';
import { docPrefixes, PALETTE } from '@/db/defaults';
import { useApp, useT } from '@/store/app';
import { toast } from '@/store/ui';
import { applyStockChanges } from '@/services/inventory';
import { encodeProductThumb, type EncodedThumb } from '@/lib/image';
import { invalidateProductThumb, useThumb } from '@/lib/thumbCache';
import { generateInternalBarcode } from '@/lib/barcode';
import { Icon } from '@/components/Icon';
import { CameraScanner } from '@/components/CameraScanner';
import { localizedName } from '@/i18n';
import type { Category, CurrencyCode, Lang, ModifierGroup, Product, TaxCategory } from '@/db/types';

const blank = (): Product => ({
  id: newId('p'),
  sku: '',
  barcode: '',
  name: '',
  kana: '',
  categoryId: '',
  price: 0,
  cost: 0,
  unit: '',
  trackStock: true,
  stock: 0,
  minStock: 0,
  isService: false,
  active: true,
  color: PALETTE[0],
  image: '',
  imageRev: 0,
  modifierGroupIds: [],
  favorite: false,
  taxCategory: 'standard',
  sort: 0,
  createdAt: Date.now(),
  updatedAt: Date.now(),
});

export function ProductForm({
  product,
  categories,
  modifierGroups,
  onClose,
}: {
  product: Product | null;
  categories: Category[];
  modifierGroups: ModifierGroup[];
  onClose: () => void;
}) {
  const t = useT();
  const user = useApp((s) => s.user);
  const settings = useApp((s) => s.settings);
  const lang = settings.lang;
  const isNew = !product;
  const [draft, setDraft] = useState<Product>(() => product ?? blank());
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [pendingThumb, setPendingThumb] = useState<EncodedThumb | null>(null);
  const [removeThumb, setRemoveThumb] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const { src: savedThumb } = useThumb(draft.id, draft.imageRev, draft.image);

  useEffect(() => {
    if (!pendingThumb) {
      queueMicrotask(() => setPreviewUrl(''));
      return;
    }
    const url = URL.createObjectURL(new Blob([pendingThumb.bytes], { type: pendingThumb.mime }));
    queueMicrotask(() => setPreviewUrl(url));
    return () => URL.revokeObjectURL(url);
  }, [pendingThumb]);

  const activePreview = removeThumb ? '' : previewUrl || savedThumb || '';

  const set = <K extends keyof Product>(key: K, value: Product[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const setI18n = (targetLang: Lang, field: 'name' | 'description', value: string) =>
    setDraft((d) => ({
      ...d,
      i18n: {
        ...d.i18n,
        [targetLang]: { ...d.i18n?.[targetLang], [field]: value },
      },
    }));

  const setAltPrice = (curr: CurrencyCode, value: number) =>
    setDraft((d) => ({
      ...d,
      prices: { ...d.prices, [curr]: value },
    }));

  const pickImage = async (file: File) => {
    try {
      // C-01: Canvas 圧縮は DB トランザクション外で先に完了させる
      const encoded = await encodeProductThumb(file, 320);
      setPendingThumb(encoded);
      setRemoveThumb(false);
      set('image', '');
    } catch {
      toast.error(t('common.error'));
    }
  };

  const makeBarcode = async () => {
    const keys = await db.products.orderBy('barcode').uniqueKeys();
    set('barcode', generateInternalBarcode(new Set(keys.filter((k): k is string => typeof k === 'string' && k !== ''))));
  };

  const makeSku = async () => {
    const seq = await nextSeq('sku');
    set('sku', `${docPrefixes(lang).sku}${String(seq).padStart(4, '0')}`);
  };

  const margin = draft.price > 0 ? ((draft.price - draft.cost) / draft.price) * 100 : 0;

  const save = async (addAnother = false) => {
    if (!draft.name.trim()) return;
    setBusy(true);
    try {
      const nextRev = removeThumb
        ? 0
        : pendingThumb
          ? (draft.imageRev ?? 0) + 1
          : (draft.imageRev ?? 0);
      const next: Product = {
        ...draft,
        name: draft.name.trim(),
        kana: draft.kana?.trim() || '',
        sku: draft.sku.trim(),
        barcode: draft.barcode.trim(),
        image: removeThumb || pendingThumb ? '' : draft.image,
        imageRev: nextRev,
        updatedAt: Date.now(),
      };
      if (next.barcode) {
        const clash = await db.products.where('barcode').equals(next.barcode).first();
        if (clash && clash.id !== next.id && clash.active) {
          toast.error(t('products.barcodeTaken', { name: clash.name }));
          return;
        }
      }
      const before = product && product.id === next.id ? product.stock : 0;
      await db.transaction('rw', [db.products, db.productImages, db.stockMovements], async () => {
        await db.products.put(next);
        if (removeThumb) {
          await db.productImages.delete(next.id);
        } else if (pendingThumb) {
          await db.productImages.put({
            productId: next.id,
            mime: pendingThumb.mime,
            bytes: pendingThumb.bytes,
            w: pendingThumb.w,
            h: pendingThumb.h,
            rev: nextRev,
          });
        }

        // フォーム上で直接入力された在庫増減も在庫移動台帳に記録する
        if (next.trackStock && !next.isService && next.stock !== before) {
          await db.products.update(next.id, { stock: before });
          await applyStockChanges(
            [
              {
                productId: next.id,
                delta: next.stock - before,
                type: !product || product.id !== next.id ? 'init' : 'adjust',
                cost: next.cost,
                refType: 'product-form',
                note: '',
              },
            ],
            user,
          );
        }
      });

      if (removeThumb || pendingThumb) {
        invalidateProductThumb(next.id);
      }

      toast.success(t('common.saved'));
      if (addAnother) {
        setDraft({ ...blank(), categoryId: next.categoryId, color: next.color });
        setPendingThumb(null);
        setRemoveThumb(false);
      } else {
        onClose();
      }
    } catch {
      toast.error(t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={isNew ? t('products.new') : t('products.edit')}
      footer={
        <>
          {!isNew && (
            <Button
              icon="copy"
              aria-label={t('common.duplicate')}
              onClick={() => {
                setPendingThumb(null);
                setRemoveThumb(false);
                setDraft({
                  ...draft,
                  id: newId('p'),
                  name: `${draft.name} (2)`,
                  sku: '',
                  barcode: '',
                  stock: 0,
                  image: '',
                  imageRev: 0,
                  createdAt: Date.now(),
                });
              }}
            >
              <span className="hide-sm">{t('common.duplicate')}</span>
            </Button>
          )}
          <span className="grow" />
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          {isNew && (
            <Button onClick={() => void save(true)} disabled={busy || !draft.name.trim()}>
              {t('common.saveAndNew')}
            </Button>
          )}
          <Button variant="primary" onClick={() => void save()} disabled={busy || !draft.name.trim()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="col gap-16">
        <div className="product-form-head">
          <label className="image-drop" title={t('products.image')}>
            {activePreview ? (
              <img src={activePreview} alt="" />
            ) : (
              <span className="image-drop-empty">
                <Icon name="image" size={26} />
                <span>{t('products.addImage')}</span>
              </span>
            )}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void pickImage(file);
                e.target.value = '';
              }}
            />
          </label>
          <div className="col gap-12 grow">
        <div className="grid grid-3">
          <Field label={t('common.name')} required>
            <Input initialFocus value={draft.name} onChange={(e) => set('name', e.target.value)} />
          </Field>
          <Field label={t('products.kana')}>
            <Input value={draft.kana ?? ''} onChange={(e) => set('kana', e.target.value)} />
          </Field>
          <Field label={t('common.category')}>
            <Select value={draft.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
              <option value="">{t('products.noCategory')}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {localizedName(c, lang)}
                </option>
              ))}
            </Select>
          </Field>
        </div>

          </div>
        </div>
        {activePreview && (
          <div className="row gap-8" style={{ marginTop: -8 }}>
            <Button
              size="sm"
              variant="ghost"
              icon="trash"
              onClick={() => {
                setPendingThumb(null);
                setRemoveThumb(true);
                set('image', '');
              }}
            >
              {t('products.removeImage')}
            </Button>
          </div>
        )}

        <div className="grid grid-3">
          <Field label={t('common.price')} required>
            <MoneyInput value={draft.price} onChange={(v) => set('price', v)} />
          </Field>
          <Field label={t('common.cost')} hint={`${t('products.margin')}: ${margin.toFixed(0)}%`}>
            <MoneyInput value={draft.cost} onChange={(v) => set('cost', v)} />
          </Field>
          <Field label={t('common.unit')} hint="kg, ly, cái...">
            <Input value={draft.unit} onChange={(e) => set('unit', e.target.value)} />
          </Field>
        </div>

        <div className="grid grid-2">
          <Field label={t('products.sku')}>
            <div className="input-group">
              <Input value={draft.sku} onChange={(e) => set('sku', e.target.value)} />
              <Button onClick={() => void makeSku()} title={t('products.autoCode')}>
                {t('products.auto')}
              </Button>
            </div>
          </Field>
          <Field label={t('products.barcode')} hint={t('products.barcodeHint')}>
            <div className="input-group">
              <Input
                value={draft.barcode}
                inputMode="numeric"
                onChange={(e) => set('barcode', e.target.value)}
              />
              <Button
                icon="scan"
                onClick={() => setScanning(true)}
                title={t('scan.title')}
                aria-label={t('scan.title')}
              />
              <Button onClick={() => void makeBarcode()} title={t('products.autoCode')}>
                {t('products.auto')}
              </Button>
            </div>
          </Field>
        </div>

        <div className="card card-pad">
          <Checkbox
            checked={draft.isService}
            onChange={(v) => set('isService', v)}
            label={t('products.isService')}
          />
          {!draft.isService && (
            <>
              <div className="mt-8">
                <Checkbox
                  checked={draft.trackStock}
                  onChange={(v) => set('trackStock', v)}
                  label={t('products.trackStock')}
                />
              </div>
              {draft.trackStock && (
                <div className="grid grid-2 mt-12">
                  <Field label={t('inv.currentStock')}>
                    <NumberInput value={draft.stock} onChange={(v) => set('stock', v)} step={1} />
                  </Field>
                  <Field label={t('products.minStock')}>
                    <NumberInput value={draft.minStock} onChange={(v) => set('minStock', v)} min={0} />
                  </Field>
                </div>
              )}
            </>
          )}
        </div>

        {modifierGroups.length > 0 && (
          <Field label={t('products.modifiers')}>
            <div className="row wrap gap-8">
              {modifierGroups.map((g) => {
                const active = draft.modifierGroupIds.includes(g.id);
                return (
                  <button
                    key={g.id}
                    type="button"
                    className={`chip ${active ? 'active' : ''}`}
                    onClick={() =>
                      set(
                        'modifierGroupIds',
                        active
                          ? draft.modifierGroupIds.filter((id) => id !== g.id)
                          : [...draft.modifierGroupIds, g.id],
                      )
                    }
                  >
                    {localizedName(g, lang)}
                  </button>
                );
              })}
            </div>
          </Field>
        )}

        <details className="card card-pad">
          <summary className="strong small clickable">{t('products.multilangSection')}</summary>
          <div className="col gap-12 mt-12">
            <div className="grid grid-3">
              <Field label={t('products.nameJa')}>
                <Input value={draft.i18n?.ja?.name ?? ''} onChange={(e) => setI18n('ja', 'name', e.target.value)} />
              </Field>
              <Field label={t('products.nameEn')}>
                <Input value={draft.i18n?.en?.name ?? ''} onChange={(e) => setI18n('en', 'name', e.target.value)} />
              </Field>
              <Field label={t('products.nameVi')}>
                <Input value={draft.i18n?.vi?.name ?? ''} onChange={(e) => setI18n('vi', 'name', e.target.value)} />
              </Field>
            </div>
            <Field label={t('products.description')}>
              <Input
                value={draft.i18n?.[lang]?.description ?? ''}
                onChange={(e) => setI18n(lang, 'description', e.target.value)}
              />
            </Field>
            <div className="grid grid-3">
              {(['JPY', 'USD', 'VND'] as CurrencyCode[]).map((c) => {
                const rate = c !== settings.currency ? (settings.exchangeRates?.[c] ?? 0) : 0;
                const suggested = rate > 0 && draft.price > 0 ? convertByRate(draft.price, settings.currency, c, rate) : 0;
                return (
                  <Field key={c} label={t('products.altPrice', { currency: c })}>
                    <MoneyInput currency={c} value={draft.prices?.[c] ?? 0} onChange={(v) => setAltPrice(c, v)} />
                    {suggested > 0 && (draft.prices?.[c] ?? 0) !== suggested && (
                      <Button size="sm" variant="ghost" onClick={() => setAltPrice(c, suggested)}>
                        {t('products.suggestAltPrice', { amount: formatAmount(suggested, c, lang) })}
                      </Button>
                    )}
                  </Field>
                );
              })}
            </div>
          </div>
        </details>

        <div className="grid grid-2">
          <Field label={t('common.color')}>
            <ColorPicker value={draft.color} onChange={(c) => set('color', c)} colors={PALETTE} />
          </Field>
          <Field label={t('tax.category')}>
            <Select
              value={draft.taxCategory ?? 'standard'}
              onChange={(e) => set('taxCategory', e.target.value as TaxCategory)}
            >
              <option value="standard">{t('tax.standard')}</option>
              <option value="reduced">{t('tax.reduced')}</option>
              <option value="exempt">{t('tax.exempt')}</option>
            </Select>
          </Field>
          <div className="col gap-8">
            <Checkbox
              checked={draft.favorite}
              onChange={(v) => set('favorite', v)}
              label={t('products.favorite')}
            />
            <Checkbox checked={draft.active} onChange={(v) => set('active', v)} label={t('common.active')} />
          </div>
        </div>
      </div>
      {scanning && (
        <CameraScanner
          onClose={() => setScanning(false)}
          onDetect={(code) => {
            set('barcode', code);
            setScanning(false);
          }}
        />
      )}
    </Modal>
  );
}
