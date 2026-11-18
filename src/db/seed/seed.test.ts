import 'fake-indexeddb/auto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { computeTotals } from '@/core/cart';
import { localizedName, localizedUnit } from '@/i18n';
import { db } from '../db';
import { ean13CheckDigit } from '@/lib/barcode';
import { EN_CATALOG } from './en';
import { JA_CATALOG } from './ja';
import { VI_CATALOG } from './vi';
import { seedWorkspace } from './index';

describe('日本市場向けサンプルデータ(うりと商店・喫茶・食堂)のシード検証 (D-06)', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('小売「うりと商店」は31品・軽減/標準税率・有効JAN13・在庫僅少品・売掛客・返金履歴を含む', async () => {
    await seedWorkspace({
      businessType: 'retail',
      lang: 'ja',
      currency: 'JPY',
      shopName: 'うりと商店',
      ownerName: '店主',
      withSampleData: true,
      withSampleHistory: true,
      loadImages: false,
    });

    const products = await db.products.toArray();
    expect(products).toHaveLength(31);
    // 軽減税率 23品 (R01-R23) と 標準税率 8品 (R24-R31)
    expect(products.filter((p) => p.taxCategory === 'reduced')).toHaveLength(23);
    expect(products.filter((p) => p.taxCategory === 'standard')).toHaveLength(8);
    // R01-R31 すべての社内JANがプレフィックス20・13桁チェックデジット有効
    for (const p of products) {
      expect(p.barcode).toMatch(/^20\d{11}$/);
      expect(ean13CheckDigit(p.barcode.slice(0, 12))).toBe(Number(p.barcode[12]));
      expect(p.kana).toBeTruthy();
    }
    // 在庫僅少サンプルが存在する
    expect(products.some((p) => p.trackStock && p.stock <= p.minStock)).toBe(true);

    const customers = await db.customers.toArray();
    expect(customers.some((c) => c.debt > 0)).toBe(true);

    const orders = await db.orders.toArray();
    expect(orders.length).toBeGreaterThan(80);
    expect(orders.some((o) => o.refunds.length > 0)).toBe(true);
    // payOrder相当の税計算で算出されていること（複数税率明細整合性）
    const settings = (await db.settings.get('app'))!;
    const first = orders[0];
    const recomputed = computeTotals({
      items: first.items,
      discountType: first.discountType,
      discountValue: first.discountValue,
      serviceChargeRate: settings.serviceChargeRate,
      taxMode: settings.taxMode,
      taxRate: settings.taxRate,
      taxRates: settings.taxRates,
      taxRounding: settings.taxRounding,
      orderType: first.type,
      eatInRule: settings.eatInRule,
      roundTo: settings.roundTo,
    });
    expect(first.total).toBe(recomputed.total);
    expect(first.tax).toBe(recomputed.tax);
  });

  it('カフェ「喫茶うりと」は12品・店内飲食税率切替有効・座席エリア付きでシードされる', async () => {
    await seedWorkspace({
      businessType: 'cafe',
      lang: 'ja',
      currency: 'JPY',
      shopName: '喫茶うりと',
      ownerName: '店主',
      withSampleData: true,
      withSampleHistory: true,
      loadImages: false,
    });

    const settings = (await db.settings.get('app'))!;
    expect(settings.eatInRule).toBe(true);
    const products = await db.products.toArray();
    expect(products).toHaveLength(12);
    expect(await db.diningTables.count()).toBe(10);

    const orders = await db.orders.toArray();
    expect(orders.some((o) => o.type === 'dine_in')).toBe(true);
    expect(orders.some((o) => o.type === 'takeaway')).toBe(true);
  });

  it('食堂「うりと食堂」は12品・酒類のみ標準10%固定・定食持ち帰り8%でシードされる', async () => {
    await seedWorkspace({
      businessType: 'restaurant',
      lang: 'ja',
      currency: 'JPY',
      shopName: 'うりと食堂',
      ownerName: '店主',
      withSampleData: true,
      withSampleHistory: false,
      loadImages: false,
    });

    const products = await db.products.toArray();
    expect(products).toHaveLength(12);
    const beer = products.find((p) => p.name.includes('生ビール'));
    const setMeal = products.find((p) => p.name.includes('生姜焼き'));
    expect(beer?.taxCategory).toBe('standard');
    expect(setMeal?.taxCategory).toBe('reduced');
  });
});

describe('多言語カタログ・サンプル画像検証', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('全カタログ（JA・VI・EN × 3業態）のサンプル画像ファイルが public 配下に実在し、商品画像が割り当てられている', () => {
    const publicDir = join(process.cwd(), 'public');
    const catalogs = [
      { lang: 'ja', cat: JA_CATALOG },
      { lang: 'vi', cat: VI_CATALOG },
      { lang: 'en', cat: EN_CATALOG },
    ] as const;

    for (const { lang, cat } of catalogs) {
      for (const bt of ['retail', 'cafe', 'restaurant'] as const) {
        const set = cat[bt];
        const withImg = set.products.filter((p) => Boolean(p.image));
        expect(withImg.length, `${lang}/${bt} should have sample images`).toBeGreaterThan(0);
        for (const p of withImg) {
          const rel = p.image!.replace(/^\.\//, '');
          expect(existsSync(join(publicDir, rel)), `Missing image: ${rel}`).toBe(true);
        }
      }
    }
  });

  it('シードした商品・カテゴリ・オプションは UI言語切替 (ja/vi/en) に応じて動的に翻訳名を返す', async () => {
    await seedWorkspace({
      businessType: 'cafe',
      lang: 'vi',
      currency: 'VND',
      shopName: 'Urito Cafe',
      ownerName: 'Chủ quán',
      withSampleData: true,
      withSampleHistory: false,
      loadImages: false,
    });

    const products = await db.products.toArray();
    const categories = await db.categories.toArray();
    const groups = await db.modifierGroups.toArray();

    expect(products.every((p) => p.i18n?.ja?.name && p.i18n?.vi?.name && p.i18n?.en?.name)).toBe(true);
    expect(categories.every((c) => c.i18n?.ja?.name && c.i18n?.vi?.name && c.i18n?.en?.name)).toBe(true);
    expect(groups.every((g) => g.i18n?.ja?.name && g.i18n?.vi?.name && g.i18n?.en?.name)).toBe(true);

    const blackCoffee = products.find((p) => p.name === 'Cà phê đen')!;
    expect(localizedName(blackCoffee, 'vi')).toBe('Cà phê đen');
    expect(localizedName(blackCoffee, 'ja')).toBe('ブラックコーヒー');
    expect(localizedName(blackCoffee, 'en')).toBe('Black Coffee');

    await Promise.all(db.tables.map((t) => t.clear()));
    await seedWorkspace({
      businessType: 'retail',
      lang: 'ja',
      currency: 'JPY',
      shopName: 'うりと商店',
      ownerName: '店主',
      withSampleData: true,
      withSampleHistory: false,
      loadImages: false,
    });
    const water = (await db.products.toArray()).find((p) => p.name.includes('ミネラルウォーター'))!;
    expect(localizedName(water, 'ja')).toBe('ミネラルウォーター 500ml');
    expect(localizedName(water, 'vi')).toBe('Nước khoáng 500ml');
    expect(localizedName(water, 'en')).toBe('Mineral Water 500ml');
    expect(localizedUnit(water, 'vi')).toBe('chai');
    expect(localizedUnit(water, 'en')).toBe('btl');
  });
});
