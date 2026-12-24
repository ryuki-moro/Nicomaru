// 会場の360度写真の登録と、新郎新婦の「会場を見る」（#414）、照明の切り替え（#419）。npm run dev:d1（:3104）を起動してから実行する。
// SCREENSHOT_DIR を指定すると、途中の画面をそこへ保存する。
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, request } from '@playwright/test';
import { getPlatformProxy } from 'wrangler';

const origin = 'http://127.0.0.1:3104';
const { users, ids } = JSON.parse(await readFile('.wrangler/app-local/credentials.json', 'utf8'));
const contexts = [];
// fullPage はビューアの大きさを一時的に変えるので、スタッフの画面だけに使う
const shot = (page, name, fullPage = false) =>
  process.env.SCREENSHOT_DIR
    ? page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/${name}.png`, fullPage })
    : null;

beforeEach(async () => {
  const platform = await getPlatformProxy({
    configPath: 'cloudflare/wrangler.jsonc',
    persist: { path: '.wrangler/app-local/v3' },
  });
  try {
    await platform.env.DB.prepare('DELETE FROM rateLimit').run();
  } finally {
    await platform.dispose();
  }
});
after(async () => Promise.all(contexts.map((c) => c.dispose())));

async function login(name) {
  const context = await request.newContext({
    baseURL: origin,
    extraHTTPHeaders: { Origin: origin },
  });
  contexts.push(context);
  const response = await context.post('/api/auth/password-login', { data: users[name] });
  assert.equal(response.status(), 200, `login ${name}`);
  return context;
}

/** 画面の読み込み（hydration）が終わるまで待つ。前に押すと React でなく素のフォーム送信になる */
async function waitHydrated(page) {
  await page.waitForFunction(() => {
    const button = [...document.querySelectorAll('button[type="submit"]')].find((b) =>
      b.textContent?.includes('更新する'),
    );
    return Boolean(button) && Object.keys(button).some((key) => key.startsWith('__reactProps'));
  });
}

test(
  'スタッフが写真を登録して地点とつながりを決め、新郎新婦が地点を移って見られる',
  { timeout: 300000 },
  async () => {
    const plannerApi = await login('plannerA');
    const hallName = `360ホール${Date.now() % 100000}`;
    const hall = await (
      await plannerApi.post(`/api/venues/${ids.venueA}/halls`, {
        data: {
          name: hallName,
          hallShape: 'tall',
          widthM: 10,
          depthM: 16,
          takasagoX: 0.5,
          takasagoY: 0.05,
          active: true,
        },
      })
    ).json();
    const browser = await chromium.launch({
      headless: true,
      ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
        ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
        : {}),
    });
    try {
      const context = await browser.newContext({
        baseURL: origin,
        storageState: await plannerApi.storageState(),
        viewport: { width: 1200, height: 1400 },
      });
      const page = await context.newPage();
      await page.goto(`/venues/${ids.venueA}/halls`);
      await page.getByRole('link', { name: `${hallName}の360度写真` }).click();
      await page.waitForURL(`**/venues/${ids.venueA}/halls/${hall.id}`);

      // 2枚登録する。ブラウザーで WebP に描き直して送る
      for (const n of ['takasago-front', 'entrance']) {
        await page
          .getByLabel('写真を選んで登録')
          .setInputFiles(`demo/venue-360/panoramas/${n}-normal.webp`);
        await page.getByRole('status').filter({ hasText: '写真を登録しました' }).waitFor();
      }
      // 2枚目（選択中）を矢印キーで下へ動かして保存
      const second = page.getByRole('button', { name: '地点2。矢印キーで動かせます' });
      await second.focus();
      for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowDown');
      await page.getByRole('button', { name: '地点を保存' }).click();
      await page.getByRole('status').filter({ hasText: '地点2を保存しました' }).waitFor();
      // 1枚目は上へ
      await page.getByRole('button', { name: '地点1。矢印キーで動かせます' }).focus();
      for (let i = 0; i < 25; i++) await page.keyboard.press('ArrowUp');
      await page.getByRole('button', { name: '地点を保存' }).click();
      await page.getByRole('status').filter({ hasText: '地点1を保存しました' }).waitFor();
      // 地点1に披露宴照明の写真を足す（#419）
      await page
        .getByLabel('地点1の披露宴の写真を登録')
        .setInputFiles('demo/venue-360/panoramas/takasago-front-reception.webp');
      await page
        .getByRole('status')
        .filter({ hasText: '地点1の披露宴の写真を登録しました' })
        .waitFor();
      await page.getByRole('img', { name: '地点1の披露宴の360度写真' }).waitFor();

      await page.getByRole('button', { name: '近い地点同士をつなぐ' }).click();
      await page.getByRole('button', { name: 'つながりを保存' }).click();
      await page.getByRole('status').filter({ hasText: 'つながりを保存しました' }).waitFor();
      await shot(page, 'staff-panoramas', true);

      // 登録された写真は WebP で、位置情報（Exif）を持たない
      const { panoramas, links } = await page.evaluate(async () => ({
        panoramas: [...document.querySelectorAll('img[alt$="の360度写真"]')].map((i) => i.src),
        links: document.querySelectorAll('svg line').length,
      }));
      assert.equal(links, 1);
      const image = await plannerApi.get(panoramas[0]);
      assert.equal(image.headers()['content-type'], 'image/webp');
      const bytes = await image.body();
      assert.equal(bytes.subarray(8, 12).toString(), 'WEBP');
      assert.equal(bytes.includes(Buffer.from('EXIF')), false);

      // 案件の会場に設定すると、新郎新婦のマイページに入口が出る
      const couple = await login('coupleA');
      const coupleContext = await browser.newContext({
        baseURL: origin,
        storageState: await couple.storageState(),
        viewport: { width: 390, height: 844 },
      });
      const couplePage = await coupleContext.newPage();
      await page.goto(`/cases/${ids.caseA}/edit`);
      await waitHydrated(page);
      await page.getByLabel('会場（任意）').selectOption({ label: '未設定' });
      await page.getByRole('button', { name: '更新する' }).click();
      await page.waitForURL((url) => url.pathname === `/cases/${ids.caseA}`);
      await couplePage.goto('/mypage');
      assert.equal(await couplePage.getByRole('link', { name: /会場を見る/ }).count(), 0);

      await page.goto(`/cases/${ids.caseA}/edit`);
      await waitHydrated(page);
      await page.getByLabel('会場（任意）').selectOption({ label: hallName });
      await page.getByRole('button', { name: '更新する' }).click();
      await page.waitForURL((url) => url.pathname === `/cases/${ids.caseA}`);

      await couplePage.goto('/mypage');
      await couplePage.getByRole('link', { name: /会場を見る/ }).click();
      await couplePage.waitForURL('**/mypage/venue');
      await couplePage.getByRole('heading', { name: '会場を見る' }).waitFor();
      await couplePage.getByText(hallName).waitFor();
      // ビューアが写真を描き、ミニ会場図と地点間の矢印が出る
      await couplePage.locator('.psv-canvas').waitFor();
      await couplePage.locator('.psv-map').waitFor();
      await couplePage.locator('.psv-loader-container').waitFor({ state: 'hidden' });
      await couplePage.waitForTimeout(1500);
      await shot(couplePage, 'couple-venue');
      assert.match((await couplePage.locator('.psv-caption-content').textContent()) ?? '', /場所1/);

      // 照明を切り替えても、向き・ズーム・地点はそのまま（#419）
      const lighting = couplePage.getByRole('group', { name: '照明' });
      const normal = lighting.getByRole('button', { name: '通常' });
      const reception = lighting.getByRole('button', { name: '披露宴' });
      assert.equal(await normal.getAttribute('aria-pressed'), 'true');
      const view = () =>
        couplePage.evaluate(() => {
          const viewer = document.querySelector('.venue-tour').photoSphereViewer;
          return {
            ...viewer.getPosition(),
            zoom: viewer.getZoomLevel(),
            panorama: viewer.config.panorama,
            loading: viewer.state.loadingPromise !== null,
          };
        });
      await couplePage.evaluate(() => {
        const viewer = document.querySelector('.venue-tour').photoSphereViewer;
        viewer.rotate({ yaw: 1.1, pitch: 0.2 });
        viewer.zoom(60);
      });
      await couplePage.waitForTimeout(500);
      await shot(couplePage, 'couple-venue-normal');
      const before = await view();
      assert.match(before.panorama, /variant=normal/);
      await reception.click();
      await couplePage.waitForFunction(() => {
        const viewer = document.querySelector('.venue-tour').photoSphereViewer;
        return (
          viewer.config.panorama.includes('variant=reception') &&
          viewer.state.loadingPromise === null
        );
      });
      const after = await view();
      assert.equal(await reception.getAttribute('aria-pressed'), 'true');
      assert.ok(Math.abs(after.yaw - before.yaw) < 1e-6, `yaw ${before.yaw} → ${after.yaw}`);
      assert.ok(
        Math.abs(after.pitch - before.pitch) < 1e-6,
        `pitch ${before.pitch} → ${after.pitch}`,
      );
      assert.equal(after.zoom, before.zoom);
      assert.match((await couplePage.locator('.psv-caption-content').textContent()) ?? '', /場所1/);
      // 矢印（地点間のつながり）も残る
      assert.ok(
        (await couplePage.locator('.psv-virtual-tour-arrows .psv-virtual-tour-link').count()) > 0,
      );
      await couplePage.waitForTimeout(500);
      await shot(couplePage, 'couple-venue-reception');
      // 矢印を押して場所2へ移る
      await couplePage.locator('.psv-virtual-tour-arrows .psv-virtual-tour-link').first().click();
      await couplePage
        .locator('.psv-caption-content')
        .filter({ hasText: '場所2' })
        .waitFor({ state: 'attached', timeout: 30000 });
      await couplePage.waitForTimeout(1500);
      await shot(couplePage, 'couple-venue-moved');
      // 場所2には通常照明しか無いので、通常で見せ、披露宴は選べない
      assert.equal(await reception.isDisabled(), true);
      assert.equal(await normal.getAttribute('aria-pressed'), 'true');
      // 場所1へ戻ると、選んでいた披露宴照明で見せる
      await couplePage.locator('.psv-virtual-tour-arrows .psv-virtual-tour-link').first().click();
      await couplePage
        .locator('.psv-caption-content')
        .filter({ hasText: '場所1' })
        .waitFor({ state: 'attached', timeout: 30000 });
      assert.match((await view()).panorama, /variant=reception/);
      assert.equal(await reception.getAttribute('aria-pressed'), 'true');
    } finally {
      await browser.close();
    }
  },
);

test('他の式場の職員は写真を見られず、Exif の残る写真や Origin の無い登録は断る', async () => {
  const admin = await login('adminA');
  const hall = await (
    await admin.post(`/api/venues/${ids.venueA}/halls`, {
      data: {
        name: `検証${Date.now() % 100000}`,
        hallShape: 'wide',
        widthM: 18,
        depthM: 12,
        takasagoX: 0.5,
        takasagoY: 0.04,
        active: true,
      },
    })
  ).json();
  const url = `/api/venues/${ids.venueA}/halls/${hall.id}/panoramas`;
  const webp = await readFile('demo/venue-360/panoramas/entrance-normal.webp');
  // VP8X の後ろに EXIF を足した WebP
  const exif = Buffer.concat([
    webp.subarray(0, 12),
    Buffer.from('EXIF\x04\x00\x00\x00GPS!'),
    webp.subarray(12),
  ]);
  exif.writeUInt32LE(exif.length - 8, 4);
  const post = (ctx, data, headers = {}) =>
    ctx.post(url, { data, headers: { 'content-type': 'image/webp', ...headers } });
  assert.equal((await post(admin, exif)).status(), 400);
  assert.equal((await post(admin, webp, { Origin: 'https://evil.example' })).status(), 403);
  const created = await (await post(admin, webp)).json();
  const image = `/api/halls/${hall.id}/panoramas/${created.id}/image`;
  assert.equal((await admin.get(image)).status(), 200);
  for (const name of ['plannerB', 'coupleB'])
    assert.equal((await (await login(name)).get(image)).status(), 404, name);
  assert.equal((await post(await login('plannerB'), webp)).status(), 403);
});

test('会場の画面から3D（SPZ）を登録・位置合わせ・削除でき、SPZ でないファイルは断る（#964・#965）', async () => {
  const planner = await login('plannerA');
  const hall = await (
    await planner.post(`/api/venues/${ids.venueA}/halls`, {
      data: {
        name: `3D登録${Date.now() % 100000}`,
        hallShape: 'wide',
        widthM: 18,
        depthM: 12,
        takasagoX: 0.5,
        takasagoY: 0.12,
        active: true,
      },
    })
  ).json();
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {}),
  });
  try {
    const context = await browser.newContext({
      baseURL: origin,
      storageState: await planner.storageState(),
      viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();
    await page.goto(`/venues/${ids.venueA}/halls/${hall.id}`);
    const input = page.getByLabel('3Dを選んで登録');
    await page.waitForFunction(() =>
      Object.keys(document.querySelector('input[accept=".spz"]')).some((k) =>
        k.startsWith('__reactProps'),
      ),
    );
    await input.setInputFiles({
      name: 'fake.spz',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('ply\n'),
    });
    await page.getByText('SPZ形式の3Dデータ（.spz）を選んでください').waitFor();

    // 24MB。Next.js が middleware を通す本文の上限（10MB）を超えるので、分けて送れていないと壊れる
    await input.setInputFiles('demo/venue-360/venue.spz');
    await page.getByRole('status').filter({ hasText: '3Dを登録しました' }).waitFor();
    await page.getByRole('button', { name: '3Dで歩く（試験）' }).waitFor();
    await shot(page, 'staff-splat', true);
    const saved = await (await planner.get(`/api/halls/${hall.id}/splat`)).body();
    assert.equal(saved.equals(await readFile('demo/venue-360/venue.spz')), true);

    // 3Dと会場図の角を3か所タップして合わせる（#965）。venue.spz は会場図と同じ座標なので、動かない置き方になる
    await page.getByRole('button', { name: '会場図に合わせる' }).click();
    // 枠より 16px 外まで広がるタップの範囲の中で、枠の中の割合 (x, y) を押す
    const tap = async (name, x, y) => {
      const target = page.getByRole('button', { name: `${name}に点を置く` });
      const { width, height } = await target.boundingBox();
      await target.click({
        position: { x: 16 + x * (width - 32), y: 16 + y * (height - 32) },
        timeout: 120000,
      });
    };
    await page.getByRole('button', { name: '3Dに点を置く' }).waitFor({ timeout: 120000 });
    for (const [x, y] of [
      [0, 0],
      [1, 0],
      [1, 1],
    ]) {
      // 真上から見た3Dの中で、会場の角が写る位置
      await tap('3D', x ? 0.9447 : 0.0553, y ? 0.9382 : 0.0612);
      await tap('会場図', x, y);
    }
    await page.getByAltText('会場図に合わせた3D').waitFor({ timeout: 120000 });
    await shot(page, 'staff-splat-align', true);
    const request = page.waitForRequest((r) => r.url().endsWith('/splat/alignment'));
    await page.getByRole('button', { name: 'この位置で保存' }).click();
    const alignment = (await request).postDataJSON();
    await page.getByRole('status').filter({ hasText: '3Dの位置を保存しました' }).waitFor();
    assert.equal(alignment.flip, false);
    assert.ok(Math.abs(alignment.yaw) < 0.02, JSON.stringify(alignment));
    assert.ok(Math.abs(alignment.scale - 1) < 0.02, JSON.stringify(alignment));
    for (const key of ['x', 'y', 'z'])
      assert.ok(Math.abs(alignment[key]) < 0.2, JSON.stringify(alignment));

    await page.getByRole('button', { name: '3Dを削除' }).click();
    await page.getByRole('button', { name: '削除する' }).click();
    await page.getByRole('status').filter({ hasText: '3Dを削除しました' }).waitFor();
    await page.getByLabel('3Dを選んで登録').waitFor({ state: 'attached' });
    assert.equal((await planner.get(`/api/halls/${hall.id}/splat`)).status(), 404);
  } finally {
    await browser.close();
  }
});
