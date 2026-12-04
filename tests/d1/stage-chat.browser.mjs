// チャットから演出ピンを開く（#418）: 添付して送り、新郎新婦・スタッフがリンクを開くとそのピンが選ばれた状態で出る。
// ピンを消すと「削除された演出ピン」になる。API で権限と案件の境目も確かめる。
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

/** 写真1枚つきの会場を caseA に設定し、演出を「装花」「スクリーン」の2本にする。ピンを返す */
async function preparePins() {
  const admin = await login('adminA');
  const hall = await (
    await admin.post(`/api/venues/${ids.venueA}/halls`, {
      data: {
        name: `相談ホール${Date.now() % 100000}`,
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
  const couple = await login('coupleA');
  const pin = (kind, label, x, y, heightM = null) => ({
    kind,
    label,
    note: null,
    x,
    y,
    heightM,
    path: null,
  });
  const saved = await couple.put(`/api/cases/${ids.caseA}/stage-plan`, {
    data: {
      version: 0,
      pins: [
        pin('flowers', '高砂の装花', 0.5, 0.2),
        // 地点（中央）から見て右奥。開いた直後の向きとは違う方にある
        pin('screen', '相談するスクリーン', 0.9, 0.05, 2.4),
      ],
    },
  });
  assert.equal(saved.status(), 200, await saved.text());
  return withDb(
    async (db) =>
      (
        await db
          .prepare(
            'SELECT id,kind,label,x,y,height_m FROM stage_pins WHERE case_id=? ORDER BY sort_order',
          )
          .bind(ids.caseA)
          .all()
      ).results,
  );
}

const launch = () =>
  chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {}),
  });

/** 選んだピンの印が写真の真ん中あたりに見えていること（写真がそのピンへ向いた） */
async function assertFocused(scope) {
  const canvas = scope.locator('.psv-canvas');
  await canvas.waitFor();
  const marker = scope.locator('.psv-marker--visible .stage-pin.is-selected');
  await marker.waitFor();
  const box = await canvas.boundingBox();
  const pin = await marker.boundingBox();
  const dx = Math.abs(pin.x + pin.width / 2 - (box.x + box.width / 2)) / box.width;
  const dy = Math.abs(pin.y + pin.height / 2 - (box.y + box.height / 2)) / box.height;
  assert.ok(dx < 0.1 && dy < 0.1, `ピンが写真の中央に無い (dx=${dx}, dy=${dy})`);
}

test(
  'チャットに演出ピンを付けて送り、リンクを開くとそのピンが選ばれた状態で出る。消すと「削除された演出ピン」',
  { timeout: 300000 },
  async () => {
    const pins = await preparePins();
    const screen = pins.find((p) => p.kind === 'screen');
    const flowers = pins.find((p) => p.kind === 'flowers');
    const couple = await login('coupleA');
    const planner = await login('plannerA');
    const browser = await launch();
    const errors = [];
    try {
      const open = async (api) => {
        const context = await browser.newContext({
          baseURL: origin,
          storageState: await api.storageState(),
          viewport: { width: 1280, height: 1100 },
        });
        const page = await context.newPage();
        page.setDefaultTimeout(30_000);
        page.on('pageerror', (e) => errors.push(e.message));
        return page;
      };
      const page = await open(couple);

      // 新郎新婦が添付ダイアログで「演出ピン」を選び、スクリーンのピンを付けて送る
      const body = `スクリーンの位置の相談 ${Date.now() % 100000}`;
      await page.goto('/mypage/chat');
      await page.getByRole('button', { name: '添付', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: '添付する項目を選ぶ' });
      await dialog.getByRole('button', { name: '演出ピン' }).click();
      await dialog.getByRole('button', { name: /相談するスクリーン/ }).click();
      await dialog.getByRole('button', { name: '閉じる' }).click();
      await page
        .getByRole('list', { name: '添付する項目' })
        .getByText('演出ピン: スクリーン・映像「相談するスクリーン」')
        .waitFor();
      await page.getByRole('textbox', { name: 'メッセージ' }).fill(body);
      await shot(page, 'couple-chat-attach');
      const posted = page.waitForResponse(
        (r) => r.request().method() === 'POST' && r.url().endsWith('/messages'),
      );
      await page.getByRole('button', { name: '送信', exact: true }).click();
      assert.equal((await posted).status(), 201);

      // カードを押すと「演出」が開き、そのピンが選ばれ、写真もそのピンへ向く
      const card = page
        .getByRole('list', { name: '添付された項目' })
        .getByRole('link', { name: /相談するスクリーン/ })
        .last();
      await card.waitFor();
      await shot(page, 'couple-chat-card');
      await card.click();
      await page.waitForURL(`**/mypage/stage?pin=${screen.id}`);
      await page
        .getByRole('button', { name: /相談するスクリーン/, pressed: true })
        .first()
        .waitFor();
      assert.equal(
        await page.getByRole('button', { name: /高砂の装花/, pressed: true }).count(),
        0,
      );
      await page.locator('.psv-loader-container').waitFor({ state: 'hidden' });
      await assertFocused(page);
      await page.locator('.psv-canvas').scrollIntoViewIfNeeded();
      await shot(page, 'couple-stage-from-chat');

      // スタッフは案件詳細の「演出」で同じピンが選ばれる
      const staff = await open(planner);
      await staff.goto(`/cases/${ids.caseA}/chat`);
      const staffCard = staff
        .getByRole('list', { name: '添付された項目' })
        .getByRole('link', { name: /相談するスクリーン/ })
        .last();
      await staffCard.click();
      await staff.waitForURL(`**/cases/${ids.caseA}?pin=${screen.id}#stage`);
      const section = staff.locator('#stage');
      await section
        .getByRole('button', { name: 'スクリーン・映像「相談するスクリーン」', pressed: true })
        .waitFor();
      await assertFocused(section);
      await section.scrollIntoViewIfNeeded();
      await shot(staff, 'staff-stage-from-chat');

      // 新郎新婦がスクリーンのピンを消すと、カードは「削除された演出ピン」になりリンクも消える
      const removed = await couple.put(`/api/cases/${ids.caseA}/stage-plan`, {
        data: {
          version: 1,
          pins: [
            {
              id: flowers.id,
              kind: 'flowers',
              label: flowers.label,
              note: null,
              x: flowers.x,
              y: flowers.y,
              heightM: null,
              path: null,
            },
          ],
        },
      });
      assert.equal(removed.status(), 200, await removed.text());
      await page.goto('/mypage/chat');
      const message = page.locator('div.flex.justify-end', { hasText: body }).last();
      await message.getByText('削除された演出ピン').waitFor();
      assert.equal(await message.getByRole('link', { name: /相談するスクリーン/ }).count(), 0);
      await shot(page, 'couple-chat-deleted');

      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);

test('チャットの演出ピン API: 別の案件のピン・他の式場・他の新郎新婦には付けられない', async () => {
  const pins = await preparePins();
  const [pin] = pins;
  const ref = { type: 'stage_pin', id: pin.id };
  const couple = await login('coupleA');
  // 候補は同じ案件のピンだけ
  const candidates = await (
    await couple.get(`/api/cases/${ids.caseA}/chat-refs?type=stage_pin`)
  ).json();
  assert.deepEqual(candidates.items.map((i) => i.id).sort(), pins.map((p) => p.id).sort());
  assert.equal(
    (
      await (await login('plannerB')).get(`/api/cases/${ids.caseA}/chat-refs?type=stage_pin`)
    ).status(),
    404,
  );
  // 他の式場のスタッフ・他の新郎新婦は caseA へ送れない。自分の案件へ caseA のピンを付けることもできない
  for (const name of ['plannerB', 'coupleB']) {
    assert.equal(
      (
        await (
          await login(name)
        ).post(`/api/cases/${ids.caseA}/messages`, {
          data: { body: 'x', refs: [ref] },
        })
      ).status(),
      404,
    );
  }
  assert.equal(
    (
      await (
        await login('coupleB')
      ).post(`/api/cases/${ids.caseB}/messages`, {
        data: { body: 'x', refs: [ref] },
      })
    ).status(),
    404,
  );
  // 知らない種類は 400、正しく付ければ 201
  assert.equal(
    (
      await couple.post(`/api/cases/${ids.caseA}/messages`, {
        data: { body: 'x', refs: [{ type: 'stage', id: pin.id }] },
      })
    ).status(),
    400,
  );
  const ok = await couple.post(`/api/cases/${ids.caseA}/messages`, {
    data: { body: '', refs: [ref] },
  });
  assert.equal(ok.status(), 201, await ok.text());
  assert.equal((await ok.json()).refs[0].href, `/mypage/stage?pin=${pin.id}`);
});
