// VRゴーグルで会場の360度写真を見る（#438）。npm run dev:d1（:3104）を起動してから実行する。
// ゴーグルは無いので、対応端末は navigator.xr を差し替えて真似る（isSessionSupported が true、
// requestSession は断る）。没入表示そのものは確かめられないので、断られたときのゴーグルなしの表示で、
// 写真に重ねるもの（卓名・演出ピン・地点の矢印）と、矢印をクリックして地点を移れることを確かめる。
// SCREENSHOT_DIR を指定すると、開いた画面をそこへ保存する。
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, devices, request } from '@playwright/test';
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

/** 対応端末（Quest・Vision Pro）の真似。requestSession は、ゴーグルが無いので断る */
const VR_DEVICE = () => {
  window.vrRequests = [];
  Object.defineProperty(Navigator.prototype, 'xr', {
    configurable: true,
    get: () => ({
      isSessionSupported: async (mode) => mode === 'immersive-vr',
      requestSession: async (mode) => {
        window.vrRequests.push(mode);
        throw new DOMException('ゴーグルがありません', 'NotSupportedError');
      },
    }),
  });
};
/** iPhone の Safari の真似（navigator.xr が無い） */
const NO_XR = () => {
  Object.defineProperty(Navigator.prototype, 'xr', { configurable: true, get: () => undefined });
};

async function viewerReady(page) {
  await page.locator('.psv-canvas').waitFor();
  await page.locator('.psv-loader-container').waitFor({ state: 'hidden' });
  // 対応の判定（isSessionSupported）が返るのを待つ
  await page.waitForTimeout(1000);
}

/** VR の画面に今出ている名札・矢印（画面上の位置つき） */
const vrLabels = (page) =>
  page.evaluate(() => document.querySelector('dialog [role=application]').vrTour.labels());

async function openVr(page) {
  await page.getByRole('button', { name: 'VRで見る' }).click();
  const dialog = page.getByRole('dialog', { name: /VRで見る/ });
  await dialog.waitFor();
  await dialog
    .getByRole('status')
    .filter({ hasText: 'ゴーグルで表示を始められませんでした' })
    .waitFor();
  assert.deepEqual(await page.evaluate(() => window.vrRequests), ['immersive-vr']);
  await page.waitForFunction(
    () => document.querySelector('dialog [role=application]')?.vrTour?.labels().length > 0,
  );
  return dialog;
}

test(
  '対応端末だけ「VRで見る」が出て、卓名・ピン・矢印が見え、矢印で地点を移れる',
  { timeout: 300000 },
  async () => {
    const plannerApi = await login('plannerA');
    const coupleApi = await login('coupleA');
    const hall = await (
      await plannerApi.post(`/api/venues/${ids.venueA}/halls`, {
        data: {
          name: `VR${Date.now() % 100000}`,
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
    const center = await point('center-normal.webp', 0.5, 0.57);
    const front = await point('takasago-front-normal.webp', 0.5, 0.33);
    assert.equal(
      (
        await plannerApi.put(`/api/venues/${ids.venueA}/halls/${hall.id}/panorama-links`, {
          data: { links: [[center, front]] },
        })
      ).status(),
      200,
    );
    // 写真の向きのずれがあっても、矢印は相手の地点の方向に出ること
    await db.prepare('UPDATE hall_panoramas SET yaw_offset=0.7 WHERE id=?').bind(center).run();
    const { hall_id: originalHall } = await db
      .prepare('SELECT hall_id FROM wedding_cases WHERE id=?')
      .bind(ids.caseA)
      .first();
    await db.batch([
      db.prepare('UPDATE wedding_cases SET hall_id=? WHERE id=?').bind(hall.id, ids.caseA),
      db.prepare('DELETE FROM stage_pins WHERE case_id=?').bind(ids.caseA),
      db.prepare('DELETE FROM stage_plans WHERE case_id=?').bind(ids.caseA),
    ]);
    // 卓（配置パターン）と演出ピン。名前は利用者の入力なので、HTML として解釈されないことも見る
    const layout = await plannerApi.post(`/api/cases/${ids.caseA}/seating-layouts`, {
      data: {
        name: 'VRの配置',
        hallShape: 'wide',
        tables: [
          { name: '<i>松</i>', capacity: 8, shape: 'round', x: 0.38, y: 0.4, allowedTags: [] },
          { name: '竹', capacity: 8, shape: 'round', x: 0.62, y: 0.4, allowedTags: [] },
        ],
      },
    });
    assert.equal(layout.status(), 201);
    const layoutId = (await layout.json()).id;
    const pinsSaved = await coupleApi.put(`/api/cases/${ids.caseA}/stage-plan`, {
      data: {
        version: 0,
        pins: [
          {
            kind: 'flowers',
            label: '高砂の装花',
            note: null,
            x: 0.5,
            y: 0.15,
            heightM: null,
            path: null,
          },
        ],
      },
    });
    assert.equal(pinsSaved.status(), 200, await pinsSaved.text());

    const browser = await chromium.launch({
      headless: true,
      ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
        ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
        : {}),
    });
    try {
      const newPage = async (api, init, options = {}) => {
        const context = await browser.newContext({
          baseURL: origin,
          storageState: await api.storageState(),
          viewport: { width: 1200, height: 900 },
          ...options,
        });
        if (init) await context.addInitScript(init);
        return context.newPage();
      };
      const venueUrl = `/cases/${ids.caseA}/venue?layout=${layoutId}`;

      // 非対応: ゴーグルの無い PC（そのままの Chromium）・iPhone（navigator.xr が無い）では出さない
      const pc = await newPage(plannerApi, null);
      await pc.goto(venueUrl);
      await viewerReady(pc);
      assert.equal(await pc.getByRole('button', { name: 'VRで見る' }).count(), 0);
      const iphone = await newPage(plannerApi, NO_XR, devices['iPhone 15']);
      await iphone.goto(venueUrl);
      await viewerReady(iphone);
      assert.equal(await iphone.getByRole('button', { name: 'VRで見る' }).count(), 0);

      // 対応端末: 席次の 360度ビューから開くと、高砂・卓名・地点の矢印が出る
      const page = await newPage(plannerApi, VR_DEVICE);
      await page.goto(venueUrl);
      await viewerReady(page);
      const dialog = await openVr(page);
      assert.equal(await dialog.getByRole('heading').textContent(), 'VRで見る（地点1）');
      const labels = await vrLabels(page);
      const titles = labels.map((l) => l.title);
      for (const title of ['高砂', '<i>松</i>', '竹', '地点2'])
        assert.ok(titles.includes(title), `${title} が見えない: ${titles}`);
      // 卓名は canvas に文字として描くので、HTML の要素は作らない
      assert.equal(await page.locator('dialog i').count(), 0);
      // 高砂を向いて開く（高砂の名札が横の中央）
      const area = await dialog.getByRole('application').boundingBox();
      const takasago = labels.find((l) => l.kind === 'takasago');
      assert.ok(Math.abs(takasago.x - area.width / 2) < 10, `高砂が中央から ${takasago.x}px`);
      // 松（左前）は高砂より左、竹（右前）は右
      const at = (title) => labels.find((l) => l.title === title).x;
      assert.ok(at('<i>松</i>') < takasago.x && takasago.x < at('竹'));
      await page.waitForTimeout(1500);
      await shot(page, 'vr-seating');

      // 矢印をクリックすると、同じ当たり判定で地点2へ移る
      const link = labels.find((l) => l.kind === 'link');
      await page.mouse.click(area.x + link.x, area.y + link.y);
      await dialog.getByRole('heading', { name: 'VRで見る（地点2）' }).waitFor();
      // ドラッグ（見回す）では地点を移らない
      await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
      await page.mouse.down();
      await page.mouse.move(area.x + area.width / 2 + 120, area.y + area.height / 2, { steps: 5 });
      await page.mouse.up();
      assert.equal(await dialog.getByRole('heading').textContent(), 'VRで見る（地点2）');
      // Esc で閉じて元の画面へ戻る
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'VRで見る');

      // 演出の 360度ビューから開くと、演出ピンが出る（見るだけ）
      const couplePage = await newPage(coupleApi, VR_DEVICE);
      await couplePage.goto('/mypage/stage');
      await viewerReady(couplePage);
      await openVr(couplePage);
      const pinLabels = await vrLabels(couplePage);
      assert.ok(
        pinLabels.some((l) => l.kind === 'pin' && l.title === '高砂の装花'),
        JSON.stringify(pinLabels),
      );
      await couplePage.waitForTimeout(1500);
      await shot(couplePage, 'vr-stage');
    } finally {
      await db.batch([
        db.prepare('UPDATE wedding_cases SET hall_id=? WHERE id=?').bind(originalHall, ids.caseA),
        db.prepare('DELETE FROM stage_pins WHERE case_id=?').bind(ids.caseA),
        db.prepare('DELETE FROM stage_plans WHERE case_id=?').bind(ids.caseA),
      ]);
      await browser.close();
    }
  },
);
