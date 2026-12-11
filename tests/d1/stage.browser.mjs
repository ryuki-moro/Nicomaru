// 演出ピン（#417）: 新郎新婦が会場図と360度写真にピンを置いて提出し、プランナーが差し戻し・確定する。
// npm run dev:d1（:3104）を起動してから実行する。SCREENSHOT_DIR を指定すると途中の画面を保存する。
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, request } from '@playwright/test';
import { getPlatformProxy } from 'wrangler';

const origin = 'http://127.0.0.1:3104';
const { users, ids } = JSON.parse(await readFile('.wrangler/app-local/credentials.json', 'utf8'));
const contexts = [];
const shot = (page, name, fullPage = false) =>
  process.env.SCREENSHOT_DIR
    ? page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/${name}.png`, fullPage })
    : null;

async function withDb(job) {
  const platform = await getPlatformProxy({
    configPath: 'cloudflare/wrangler.jsonc',
    persist: { path: '.wrangler/app-local/v3' },
  });
  try {
    return await job(platform.env.DB);
  } finally {
    await platform.dispose();
  }
}

beforeEach(() => withDb((db) => db.prepare('DELETE FROM rateLimit').run()));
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

/** 写真1枚つきの会場を作って caseA に設定し、caseA の演出を空にする */
async function prepareHall() {
  const admin = await login('adminA');
  const hall = await (
    await admin.post(`/api/venues/${ids.venueA}/halls`, {
      data: {
        name: `演出ホール${Date.now() % 100000}`,
        hallShape: 'wide',
        widthM: 18,
        depthM: 12,
        takasagoX: 0.5,
        takasagoY: 0.12,
        active: true,
      },
    })
  ).json();
  const photo = await (
    await admin.post(`/api/venues/${ids.venueA}/halls/${hall.id}/panoramas`, {
      data: await readFile('demo/venue-360/panoramas/center-normal.webp'),
      headers: { 'content-type': 'image/webp' },
    })
  ).json();
  await admin.patch(`/api/venues/${ids.venueA}/halls/${hall.id}/panoramas/${photo.id}`, {
    data: { x: 0.5, y: 0.57, heightM: 1.2, capturedAt: null, active: true },
  });
  await withDb((db) =>
    db.batch([
      db.prepare('UPDATE wedding_cases SET hall_id=? WHERE id=?').bind(hall.id, ids.caseA),
      db.prepare('DELETE FROM stage_pins WHERE case_id=?').bind(ids.caseA),
      db.prepare('DELETE FROM stage_plans WHERE case_id=?').bind(ids.caseA),
    ]),
  );
  return hall;
}

const launch = () =>
  chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {}),
  });

test(
  '新郎新婦がピンを置いて提出し、プランナーが差し戻し・確定すると互いに通知が届く',
  { timeout: 300000 },
  async () => {
    await prepareHall();
    const couple = await login('coupleA');
    const planner = await login('plannerA');
    const browser = await launch();
    try {
      const coupleContext = await browser.newContext({
        baseURL: origin,
        storageState: await couple.storageState(),
        viewport: { width: 1280, height: 1100 },
      });
      const page = await coupleContext.newPage();
      // 同じ版を開いたままのもう一方の画面（版の衝突を見る）
      const stale = await coupleContext.newPage();

      await page.goto('/mypage');
      await page.getByRole('link', { name: /演出/ }).click();
      await page.waitForURL('**/mypage/stage');
      await stale.goto('/mypage/stage');

      // 装花を置いて名前を変え、矢印キーで動かす
      await page.getByLabel('目印の種類').selectOption({ label: '装花' });
      await page.getByRole('button', { name: '目印を追加' }).click();
      await page.getByLabel('名前').fill('高砂の装花');
      const pin = page.getByRole('button', { name: /^装花「高砂の装花」。矢印キー/ });
      await pin.focus();
      for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowUp');
      // 入場ルート（2点）に曲がり角を足す
      await page.getByLabel('目印の種類').selectOption({ label: '入場ルート' });
      await page.getByRole('button', { name: '目印を追加' }).click();
      await page.getByRole('button', { name: '曲がり角を足す' }).click();
      assert.equal(await page.getByRole('button', { name: /^入場ルートの\d番目の点/ }).count(), 2);

      // 360度写真に同じピンが出る。写真の床を押してルートの始点を動かす
      await page.locator('.psv-canvas').waitFor();
      await page.locator('.psv-loader-container').waitFor({ state: 'hidden' });
      await page.locator('.psv-marker .stage-pin').first().waitFor();
      assert.ok((await page.locator('.psv-marker .stage-pin').count()) >= 2);
      await page.getByRole('button', { name: '写真で位置を決める' }).click();
      await page.locator('.psv-canvas').scrollIntoViewIfNeeded();
      const canvas = await page.locator('.psv-canvas').boundingBox();
      // ルートの線（地点の真下を通る）を避けて、左下の床を押す
      await page.mouse.click(canvas.x + canvas.width * 0.3, canvas.y + canvas.height * 0.8);
      await page.getByRole('status').filter({ hasText: '「入場ルート」を動かしました' }).waitFor();
      await page.waitForTimeout(800);
      await shot(page, 'couple-stage');

      await page.getByRole('button', { name: '保存する' }).click();
      await page.getByText('保存していない変更があります').waitFor({ state: 'hidden' });

      // 古い版の画面で保存すると 409 の案内が出る
      await stale.getByLabel('目印の種類').selectOption({ label: 'メモ' });
      await stale.getByRole('button', { name: '目印を追加' }).click();
      await stale.getByRole('button', { name: '保存する' }).click();
      await stale.getByText('もう一人が先に演出を保存しました').waitFor();
      await stale.close();

      await page.getByRole('button', { name: '提出する' }).click();
      await page.getByRole('button', { name: '提出する' }).last().click();
      await page.getByText('提出しました。プランナーが確認しています').waitFor();
      assert.equal(await page.getByRole('button', { name: '目印を追加' }).count(), 0);

      // プランナーに通知が届き、案件詳細の「演出」で差し戻す
      const notices = await (await planner.get('/api/notifications')).json();
      assert.ok(JSON.stringify(notices).includes('演出が提出されました'));
      const staffContext = await browser.newContext({
        baseURL: origin,
        storageState: await planner.storageState(),
        viewport: { width: 1280, height: 1100 },
      });
      const staff = await staffContext.newPage();
      await staff.goto(`/cases/${ids.caseA}#stage`);
      const section = staff.locator('#stage');
      await section.getByText('提出済み（確認待ち）').waitFor();
      await section.getByText('装花「高砂の装花」').waitFor();
      await section.locator('.psv-marker .stage-pin').first().waitFor();
      await section.scrollIntoViewIfNeeded();
      await shot(staff, 'staff-stage');
      await section.getByRole('button', { name: '修正をお願いする' }).click();
      await section.getByText('直してほしい内容を入力してください').waitFor();
      await section.getByLabel(/新郎新婦への連絡/).fill('スクリーンの位置も入れてください');
      await section.getByRole('button', { name: '修正をお願いする' }).click();
      await section.getByText('修正のお願い済み').waitFor();

      // 新郎新婦は差し戻しを見て直し、もう一度提出する
      await page.reload();
      await page.getByText('スクリーンの位置も入れてください').waitFor();
      await page.getByLabel('目印の種類').selectOption({ label: 'スクリーン・映像' });
      await page.getByRole('button', { name: '目印を追加' }).click();
      await page.getByRole('button', { name: '提出する' }).click();
      await page.getByRole('button', { name: '提出する' }).last().click();
      await page.getByText('提出しました。プランナーが確認しています').waitFor();

      await staff.reload();
      await section.getByRole('button', { name: '承認して確定' }).click();
      await section.getByText('確定済み').waitFor();
      await page.reload();
      await page.getByText('演出が確定しました。').waitFor();
      const coupleNotices = JSON.stringify(await (await couple.get('/api/notifications')).json());
      assert.ok(coupleNotices.includes('演出の修正のお願い'));
      assert.ok(coupleNotices.includes('演出が確定しました'));
    } finally {
      await browser.close();
    }
  },
);

test('演出の API: 役割・案件・状態・版・Origin で断る', async () => {
  const hall = await prepareHall();
  assert.ok(hall.id);
  const couple = await login('coupleA');
  const base = `/api/cases/${ids.caseA}/stage-plan`;
  const pins = [
    { kind: 'memo', label: 'メモ', note: null, x: 0.5, y: 0.5, heightM: null, path: null },
  ];
  // 新郎新婦以外は保存できない・他の案件は見えない
  assert.equal(
    (await (await login('plannerA')).put(base, { data: { version: 0, pins } })).status(),
    403,
  );
  assert.equal(
    (await (await login('coupleB')).put(base, { data: { version: 0, pins } })).status(),
    404,
  );
  // 範囲外の座標は 400
  assert.equal(
    (await couple.put(base, { data: { version: 0, pins: [{ ...pins[0], x: 2 }] } })).status(),
    400,
  );
  assert.equal((await couple.put(base, { data: { version: 0, pins } })).status(), 200);
  assert.equal((await couple.put(base, { data: { version: 0, pins } })).status(), 409);
  assert.equal(
    (
      await couple.put(base, {
        data: { version: 1, pins },
        headers: { Origin: 'https://evil.example' },
      })
    ).status(),
    403,
  );
  // 確定・差し戻しは提出後に担当スタッフだけ
  const decision = { decision: 'approved', feedback: null, version: 2 };
  assert.equal(
    (await (await login('plannerA')).post(`${base}/review`, { data: decision })).status(),
    422,
  );
  assert.equal((await couple.post(`${base}/submit`, { data: { version: 1 } })).status(), 200);
  assert.equal((await couple.post(`${base}/review`, { data: decision })).status(), 403);
  assert.equal(
    (await (await login('plannerB')).post(`${base}/review`, { data: decision })).status(),
    404,
  );
  assert.equal((await couple.put(base, { data: { version: 2, pins } })).status(), 422);
  // 古い版を見たまま確定しようとすると 409
  assert.equal(
    (
      await (await login('adminA')).post(`${base}/review`, { data: { ...decision, version: 1 } })
    ).status(),
    409,
  );
  assert.equal(
    (await (await login('adminA')).post(`${base}/review`, { data: decision })).status(),
    200,
  );
});
