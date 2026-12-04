// 卓を選んで「この席からの眺め」を開く（#416）。npm run dev:d1（:3104）を起動してから実行する。
// SCREENSHOT_DIR を指定すると、開いた画面をそこへ保存する。
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, request } from '@playwright/test';
import { getPlatformProxy } from 'wrangler';

const origin = 'http://127.0.0.1:3104';
const { users, ids } = JSON.parse(await readFile('.wrangler/app-local/credentials.json', 'utf8'));
const contexts = [];
let platform, db;
const shot = (page, name) =>
  process.env.SCREENSHOT_DIR
    ? page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/${name}.png` })
    : null;

before(async () => {
  platform = await getPlatformProxy({
    configPath: 'cloudflare/wrangler.jsonc',
    persist: { path: '.wrangler/app-local/v3' },
  });
  db = platform.env.DB;
  await db.prepare('DELETE FROM rateLimit').run();
});
after(async () => {
  await Promise.all(contexts.map((c) => c.dispose()));
  await platform?.dispose();
});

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

/** ビューアが写真を描き終えるまで待つ */
async function viewerReady(page) {
  await page.locator('.psv-canvas').waitFor();
  await page.locator('.psv-loader-container').waitFor({ state: 'hidden' });
  await page.waitForTimeout(1000);
}

/** 高砂の名札が、ビューアの横の中央にあること（＝高砂の方向を向いて開いた） */
async function facesTakasago(page) {
  const takasago = page.locator('.seat-marker').filter({ hasText: '高砂' });
  await takasago.waitFor();
  const mark = await takasago.boundingBox();
  const area = await page.getByRole('application').boundingBox();
  const off = Math.abs(mark.x + mark.width / 2 - (area.x + area.width / 2));
  assert.ok(off < 10, `高砂の名札が中央から ${off}px ずれている`);
}

test(
  '卓を選ぶと、最寄りの地点から高砂を向いて開き、遠い卓は目安と出る',
  { timeout: 300000 },
  async () => {
    const plannerApi = await login('plannerA');
    const coupleApi = await login('coupleA');
    // デモの会場（demo/venue-360）と同じ実寸・高砂。地点は中央と高砂の前の2つ
    const hall = await (
      await plannerApi.post(`/api/venues/${ids.venueA}/halls`, {
        data: {
          name: `眺め${Date.now() % 100000}`,
          hallShape: 'wide',
          widthM: 18,
          depthM: 12,
          takasagoX: 0.5,
          takasagoY: 0.12,
          active: true,
        },
      })
    ).json();
    const base = `/api/venues/${ids.venueA}/halls/${hall.id}/panoramas`;
    const point = async (file, x, y) => {
      const created = await (
        await plannerApi.post(base, {
          data: await readFile(`demo/venue-360/panoramas/${file}`),
          headers: { 'content-type': 'image/webp' },
        })
      ).json();
      const patched = await plannerApi.patch(`${base}/${created.id}`, {
        data: { x, y, heightM: 1.2, capturedAt: null, active: true },
      });
      assert.equal(patched.status(), 200);
      return created.id;
    };
    await point('center-normal.webp', 0.5, 0.57);
    const front = await point('takasago-front-normal.webp', 0.5, 0.33);
    // 照明が複数ある地点（#419）でも通常照明で開くこと
    assert.equal(
      (
        await plannerApi.put(`${base}/${front}/photos/reception`, {
          data: await readFile('demo/venue-360/panoramas/takasago-front-reception.webp'),
          headers: { 'content-type': 'image/webp' },
        })
      ).status(),
      200,
    );
    // 写真の向きのずれがあっても、高砂を向いて開くこと
    await db.prepare('UPDATE hall_panoramas SET yaw_offset=0.7 WHERE id=?').bind(front).run();
    const { hall_id: originalHall } = await db
      .prepare('SELECT hall_id FROM wedding_cases WHERE id=?')
      .bind(ids.caseA)
      .first();
    await db
      .prepare('UPDATE wedding_cases SET hall_id=? WHERE id=?')
      .bind(hall.id, ids.caseA)
      .run();

    // 配置パターン（送る）。卓はデモの会場の円卓と同じ位置
    const xs = [0.16, 0.38, 0.62, 0.84];
    const layoutUrl = `/api/cases/${ids.caseA}/seating-layouts`;
    const created = await plannerApi.post(layoutUrl, {
      data: {
        name: '眺めの配置',
        hallShape: 'wide',
        tables: [0.4, 0.74].flatMap((y, row) =>
          xs.map((x, i) => ({
            name: `眺${row * 4 + i + 1}`,
            capacity: 8,
            shape: 'round',
            x,
            y,
            allowedTags: [],
          })),
        ),
      },
    });
    assert.equal(created.status(), 201);
    const layoutId = (await created.json()).id;
    assert.equal(
      (await plannerApi.patch(`${layoutUrl}/${layoutId}`, { data: { offered: true } })).status(),
      204,
    );
    // 他の検証で席次が提出済みのこともあるので、作成中に戻してからこの配置パターンで保存する
    await db
      .prepare("UPDATE seating_charts SET status='draft' WHERE case_id=?")
      .bind(ids.caseA)
      .run();
    const chart = await db
      .prepare('SELECT version FROM seating_charts WHERE case_id=?')
      .bind(ids.caseA)
      .first();
    const saved = await coupleApi.put(`/api/cases/${ids.caseA}/seating-chart`, {
      data: { layoutId, version: chart?.version ?? 0, assignments: [] },
    });
    assert.equal(saved.status(), 200, await saved.text());

    const browser = await chromium.launch({
      headless: true,
      ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
        ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
        : {}),
    });
    try {
      const page = await (
        await browser.newContext({
          baseURL: origin,
          storageState: await plannerApi.storageState(),
          viewport: { width: 1200, height: 900 },
        })
      ).newPage();

      // スタッフ: 席次の確認で卓2（高砂の前の地点まで約2.3m）を選んで開く
      await page.goto(`/cases/${ids.caseA}`);
      await page.getByText('卓を押すと、その席からの眺めを開けます。').waitFor();
      await page.getByRole('button', { name: '眺2、円卓、定員8名', exact: true }).click();
      await page.getByRole('link', { name: '「眺2」からの眺め' }).click();
      await page.waitForURL(`**/cases/${ids.caseA}/venue?layout=${layoutId}&table=*`);
      await viewerReady(page);
      const status = page.getByRole('status').filter({ hasText: 'からの眺め' });
      assert.match((await status.textContent()) ?? '', /「眺2」からの眺め.*地点2（卓から約2\.3m）/);
      assert.equal(await status.getByText('目安').count(), 0);
      await facesTakasago(page);
      const shown = await page.evaluate(
        () => document.querySelector('.venue-tour').photoSphereViewer.config.panorama,
      );
      assert.ok(shown.includes(`/panoramas/${front}/image?variant=normal`), shown);
      await shot(page, 'staff-seat-view');

      // 撮影地点から遠い卓（卓8、中央の地点まで約6.5m）は目安と出る
      await page.goto(`/cases/${ids.caseA}`);
      await page.getByRole('button', { name: '眺8、円卓、定員8名', exact: true }).click();
      await page.getByRole('link', { name: '「眺8」からの眺め' }).click();
      await viewerReady(page);
      assert.match(
        (await status.textContent()) ?? '',
        /地点1（卓から約6\.5m）.*目安（近くで撮った写真がありません）/,
      );
      await facesTakasago(page);
      await shot(page, 'staff-seat-view-approx');

      // 新郎新婦: 席次の画面で卓を選ぶと「この席からの眺め」が出る
      const couplePage = await (
        await browser.newContext({
          baseURL: origin,
          storageState: await coupleApi.storageState(),
          viewport: { width: 1200, height: 900 },
        })
      ).newPage();
      await couplePage.goto('/mypage/seating');
      await couplePage.getByRole('button', { name: /^眺3、/ }).click();
      await couplePage.getByRole('link', { name: 'この席からの眺め' }).click();
      await couplePage.waitForURL(`**/mypage/venue?layout=${layoutId}&table=*`);
      await viewerReady(couplePage);
      assert.match(
        (await couplePage.getByRole('status').filter({ hasText: 'からの眺め' }).textContent()) ??
          '',
        /「眺3」からの眺め.*地点2/,
      );
      await facesTakasago(couplePage);
      await shot(couplePage, 'couple-seat-view');

      // 会場に写真が無ければ、ボタンを出さない
      await db.prepare('UPDATE wedding_cases SET hall_id=NULL WHERE id=?').bind(ids.caseA).run();
      await couplePage.goto('/mypage/seating');
      await couplePage.getByRole('button', { name: /^眺3、/ }).click();
      assert.equal(await couplePage.getByRole('link', { name: 'この席からの眺め' }).count(), 0);
    } finally {
      await db
        .prepare('UPDATE wedding_cases SET hall_id=? WHERE id=?')
        .bind(originalHall, ids.caseA)
        .run();
      await browser.close();
    }
  },
);
