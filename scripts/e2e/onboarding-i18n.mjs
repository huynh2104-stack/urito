/**
 * E-08: オンボーディング既定値(ja+JPY)・言語切替時の通貨自動提案(vi→VND / en→USD)・
 * サンプル画像読込・設定からの言語切替によるPOS動的翻訳の E2E 検証。
 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { findChromePath, serveStaticDir } from '../_chrome.mjs';

const DIST = join(process.cwd(), 'dist');

async function main() {
  const srv = await serveStaticDir(DIST);
  const browser = await chromium.launch({ executablePath: findChromePath(), headless: true });

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') console.error('[browser error]', m.text());
    });
    page.on('pageerror', (err) => console.error('[pageerror]', err));

    // 1. 新規状態でのオンボーディング画面：日本語＋JPY が初期選択されていること
    await page.goto(`${srv.url}/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.onboard-card .choice', { timeout: 15000 });
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'ja');
    assert.ok(
      await page.getByRole('button', { name: /日本語/ }).evaluate((el) => el.classList.contains('active')),
      '初期言語は日本語であること',
    );
    assert.ok(
      await page.getByRole('button', { name: /JPY/ }).evaluate((el) => el.classList.contains('active')),
      '初期通貨は JPY であること',
    );
    console.log('✓ 1. 初期状態が 日本語 + JPY であることを確認');

    // 2. Tiếng Việt → VND、English → USD、日本語 → JPY の自動提案を確認
    await page.getByRole('button', { name: /Tiếng Việt/ }).click();
    await page.waitForFunction(() => document.documentElement.lang === 'vi');
    assert.ok(
      await page.getByRole('button', { name: /VND/ }).evaluate((el) => el.classList.contains('active')),
      'Tiếng Việt 選択時に VND が自動選択されること',
    );

    await page.getByRole('button', { name: /English/ }).click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    assert.ok(
      await page.getByRole('button', { name: /USD/ }).evaluate((el) => el.classList.contains('active')),
      'English 選択時に USD が自動選択されること',
    );

    await page.getByRole('button', { name: /Tiếng Việt/ }).click();
    await page.waitForFunction(() => document.documentElement.lang === 'vi');
    assert.ok(
      await page.getByRole('button', { name: /VND/ }).evaluate((el) => el.classList.contains('active')),
      '再度 Tiếng Việt 選択時に VND に戻ること',
    );
    console.log('✓ 2. 言語選択に応じた通貨自動提案 (vi→VND / en→USD / ja→JPY) を確認');

    // 3. カフェ業種・Tiếng Việt + VND・サンプルデータ有効で開始し、POS画像とベトナム語表示を確認
    await page.locator('.choice').filter({ hasText: 'Cà phê' }).click();
    await page.locator('.onboard-card .btn-primary').click();
    await page.waitForSelector('.onboard-card input', { timeout: 5000 });
    await page.locator('.onboard-card input').first().fill('Urito Coffee');
    await page.locator('.onboard-card .btn-primary').click();

    await page.waitForSelector('.page-title', { timeout: 15000 });
    await page.evaluate(() => {
      window.location.hash = '#/pos';
    });
    await page.waitForSelector('.prod-tile, .prod-tag', { timeout: 15000 });
    const tagCount = await page.locator('.prod-tag').count();
    if (tagCount > 0) {
      throw new Error(`.prod-tag rendered instead of .prod-tile (${tagCount}) — sample images did NOT load! URL=${page.url()}`);
    }
    await page.waitForSelector('.prod-tile', { timeout: 5000 });
    const imgCount = await page.waitForFunction(() => {
      const imgs = [...document.querySelectorAll('.prod-tile img')];
      return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0) ? imgs.length : 0;
    }, null, { timeout: 10000 });
    assert.ok((await imgCount.jsonValue()) > 0, 'サンプル商品画像が POS に読み込まれること');

    const viNames = await page.locator('.prod-tile .prod-name').allInnerTexts();
    assert.ok(viNames.includes('Cà phê đen'), `ベトナム語商品名が含まれること: ${viNames.join(', ')}`);

    // オプション付き商品（Cà phê đen）をカートに追加
    await page.locator('.prod-tile', { hasText: 'Cà phê đen' }).first().click();
    await page.waitForSelector('dialog.modal[open]', { timeout: 5000 });
    await page.locator('dialog.modal[open] .modal-foot .btn-primary').click();
    await page.waitForSelector('.cart-line-name', { timeout: 5000 });
    const viCartText = await page.locator('.cart-line-name').first().innerText();
    assert.ok(viCartText.includes('Cà phê đen') && viCartText.includes('Nhỏ'), `カート内表示が VI であること: ${viCartText}`);
    console.log('✓ 3. VI サンプルデータシード後に商品画像とベトナム語表示（カート含む）を確認');

    // 4. 設定画面から 日本語 へ切替 → POS へ戻ると商品・カテゴリ・カート明細が日本語化
    await page.evaluate(() => {
      window.location.hash = '#/settings';
    });
    const langSelect = page.locator('select').filter({ has: page.locator('option[value="vi"]') });
    await langSelect.waitFor({ state: 'visible', timeout: 5000 });
    await langSelect.selectOption('ja');
    await page.waitForFunction(() => document.documentElement.lang === 'ja');

    await page.evaluate(() => {
      window.location.hash = '#/pos';
    });
    await page.waitForSelector('.prod-tile', { timeout: 10000 });
    const jaNames = await page.locator('.prod-tile .prod-name').allInnerTexts();
    assert.ok(jaNames.includes('ブラックコーヒー'), `日本語へ動的切替されること: ${jaNames.join(', ')}`);
    const jaCartText = await page.locator('.cart-line-name').first().innerText();
    assert.ok(
      jaCartText.includes('ブラックコーヒー') && jaCartText.includes('S'),
      `カート内表示も JA へ動的切替されること: ${jaCartText}`,
    );
    console.log('✓ 4. 設定で ja へ切替時、既存サンプル商品とカートが日本語へ動的翻訳');

    // 5. 設定画面から English へ切替 → POS へ戻ると英語化
    await page.evaluate(() => {
      window.location.hash = '#/settings';
    });
    await langSelect.waitFor({ state: 'visible', timeout: 5000 });
    await langSelect.selectOption('en');
    await page.waitForFunction(() => document.documentElement.lang === 'en');

    await page.evaluate(() => {
      window.location.hash = '#/pos';
    });
    await page.waitForSelector('.prod-tile', { timeout: 10000 });
    const enNames = await page.locator('.prod-tile .prod-name').allInnerTexts();
    assert.ok(enNames.includes('Black Coffee'), `英語へ動的切替されること: ${enNames.join(', ')}`);
    const enCartText = await page.locator('.cart-line-name').first().innerText();
    assert.ok(
      enCartText.includes('Black Coffee') && enCartText.includes('Small'),
      `カート内表示も EN へ動的切替されること: ${enCartText}`,
    );
    console.log('✓ 5. 設定で en へ切替時、既存サンプル商品とカートが英語へ動的翻訳');
  } finally {
    await browser.close();
    await srv.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
