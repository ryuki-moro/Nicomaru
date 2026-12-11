// 会場を3Dで歩く試験表示（#440）。npm run dev:d1（:3104）を起動してから実行する。
// デモ会場の splat（demo/venue-360/venue.spz）を R2 に置き、会場に object_key を入れて確かめる:
//   - 配信 API は写真と同じ権限（式場のスタッフ／会場の案件の新郎新婦）で、ほかの式場・splat の無い会場は 404
//   - splat のある会場で、?experimental=1 のときだけ「3Dで歩く（試験）」が出て、卓名・高砂・演出ピンが会場図の位置に重なる（HTML に入れない）
//   - キー・二本指で歩ける。通常の画面では fps の確認UIを出さず、?debug=1 のときだけ切り替えられる（会場の外へ出ないことは単体テスト）
// SCREENSHOT_DIR を指定すると、開いた画面をそこへ保存する。
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, devices, request } from '@playwright/test';
import { getPlatformProxy } from 'wrangler';

const origin = 'http://127.0.0.1:3104';
const { users, ids } = JSON.parse(await readFile('.wrangler/app-local/credentials.json', 'utf8'));
const contexts = [];
let platform, db, files;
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
  files = platform.env.FILES;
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

const walk = (page) =>
  page.evaluate(() => {
    const h = document.querySelector('dialog [role=application]').walkTour;
    return { pose: h.pose(), labels: h.labels(), loaded: h.loaded() };
  });

/**
 * 描画中の位置の z（three の座標、会場図の縦）が until（{ below } か { above }）を満たすまで待つ。
 * ソフトウェア描画は fps が低いので時間では測らない
 */
const poseUntil = (page, until) =>
  page.waitForFunction(
    (until) => {
      const p = document.querySelector('dialog [role=application]').walkTour.pose().position;
      return 'below' in until ? p.z < until.below : p.z > until.above;
    },
    until,
    { timeout: 120000, polling: 200 },
  );

/** キーを押したまま、位置が until を満たすまで歩く */
async function holdUntil(page, code, until) {
  await page.evaluate(
    (code) => document.dispatchEvent(new KeyboardEvent('keydown', { code })),
    code,
  );
  await poseUntil(page, until);
  await page.evaluate((code) => document.dispatchEvent(new KeyboardEvent('keyup', { code })), code);
}

async function viewerReady(page) {
  await page.locator('.psv-canvas').waitFor({ timeout: 120000 });
  await page.locator('.psv-loader-container').waitFor({ state: 'hidden' });
  await page.waitForTimeout(500);
}

test(
  'splat のある会場だけ「3Dで歩く（試験）」が出て、卓名・ピンが重なり、歩ける',
  { timeout: 900000 },
  async () => {
    const plannerApi = await login('plannerA');
    const coupleApi = await login('coupleA');
    const otherApi = await login('plannerB');
    const anonymous = await request.newContext({ baseURL: origin });
    contexts.push(anonymous);
    const hall = await (
      await plannerApi.post(`/api/venues/${ids.venueA}/halls`, {
        data: {
          name: `3D${Date.now() % 100000}`,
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
    const created = await (
      await plannerApi.post(base, {
        data: await readFile('demo/venue-360/panoramas/center-normal.webp'),
        headers: { 'content-type': 'image/webp' },
      })
    ).json();
    assert.equal(
      (
        await plannerApi.patch(`${base}/${created.id}`, {
          data: { x: 0.5, y: 0.57, heightM: 1.2, capturedAt: null, active: true },
        })
      ).status(),
      200,
    );
    const splatUrl = `/api/halls/${hall.id}/splat`;
    // splat の無い会場は 404
    assert.equal((await plannerApi.get(splatUrl)).status(), 404);
    const bytes = await readFile('demo/venue-360/venue.spz');
    const key = `halls/${hall.id}/venue.spz`;
    await files.put(key, bytes);
    await db
      .prepare('UPDATE venue_halls SET splat_object_key=?,splat_size_bytes=? WHERE id=?')
      .bind(key, bytes.byteLength, hall.id)
      .run();

    const { hall_id: originalHall } = await db
      .prepare('SELECT hall_id FROM wedding_cases WHERE id=?')
      .bind(ids.caseA)
      .first();
    await db.batch([
      db.prepare('UPDATE wedding_cases SET hall_id=? WHERE id=?').bind(hall.id, ids.caseA),
      db.prepare('DELETE FROM stage_pins WHERE case_id=?').bind(ids.caseA),
      db.prepare('DELETE FROM stage_plans WHERE case_id=?').bind(ids.caseA),
    ]);
    try {
      // 配信: 式場のスタッフと会場の案件の新郎新婦は全部を受け取れる。ほかの式場・未ログインは見えない
      const staff = await plannerApi.get(splatUrl);
      assert.equal(staff.status(), 200);
      assert.match(staff.headers()['cache-control'], /no-store/);
      assert.equal((await staff.body()).byteLength, bytes.byteLength);
      const couple = await coupleApi.get(splatUrl);
      assert.equal(couple.status(), 200);
      assert.equal((await couple.body()).byteLength, bytes.byteLength);
      assert.equal((await otherApi.get(splatUrl)).status(), 404);
      assert.notEqual((await anonymous.get(splatUrl)).status(), 200);

      // 卓（配置パターン）と演出ピン。名前は利用者の入力なので、HTML として解釈されないことも見る
      const layout = await plannerApi.post(`/api/cases/${ids.caseA}/seating-layouts`, {
        data: {
          name: '3Dの配置',
          hallShape: 'wide',
          tables: [
            { name: '<i>松</i>', capacity: 8, shape: 'round', x: 0.42, y: 0.3, allowedTags: [] },
            { name: '竹', capacity: 8, shape: 'round', x: 0.58, y: 0.3, allowedTags: [] },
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
        // splat の描画に WebGL2 が要る（ヘッドレスの既定では GPU が無い）
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
        ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
          ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
          : {}),
      });
      try {
        const newPage = async (api, options = {}) => {
          const context = await browser.newContext({
            baseURL: origin,
            storageState: await api.storageState(),
            // splat はソフトウェア描画で重いので、画面は小さめにする
            viewport: { width: 800, height: 600 },
            ...options,
          });
          return context.newPage();
        };
        // 3Dで歩くは試験表示なので、?experimental=1 のときだけ入口を出す
        const plainUrl = `/cases/${ids.caseA}/venue?layout=${layoutId}`;
        const venueUrl = `${plainUrl}&experimental=1`;
        const page = await newPage(plannerApi);
        await page.goto(plainUrl);
        await viewerReady(page);
        assert.equal(await page.getByRole('button', { name: '3Dで歩く（試験）' }).count(), 0);
        await page.goto(venueUrl);
        await viewerReady(page);
        const open = page.getByRole('button', { name: '3Dで歩く（試験）' });
        await open.click();
        const dialog = page.getByRole('dialog', { name: '3Dで歩く（試験）' });
        await dialog.waitFor();
        await page.waitForFunction(
          () => document.querySelector('dialog [role=application]')?.walkTour?.loaded(),
          null,
          { timeout: 120000 },
        );
        await dialog.getByRole('status').filter({ hasText: 'ドラッグで見回し' }).waitFor();
        const first = await walk(page);
        // 360度ビューの地点（0.5, 0.57）から、目の高さ 1.2m で高砂を向いて始める
        assert.ok(
          Math.abs(first.pose.hall.x - 0.5) < 0.01 && Math.abs(first.pose.hall.y - 0.57) < 0.01,
          JSON.stringify(first.pose),
        );
        assert.equal(first.pose.position.y, 1.2);
        const titles = first.labels.map((l) => l.title);
        for (const title of ['高砂', '<i>松</i>', '竹'])
          assert.ok(titles.includes(title), `${title} が見えない: ${titles}`);
        // 卓名は canvas に文字として描くので、HTML の要素は作らない
        assert.equal(await page.locator('dialog i').count(), 0);
        // 高砂は横の中央、松（左前）は高砂より左、竹（右前）は右
        const area = await dialog.getByRole('application').boundingBox();
        const at = (title) => first.labels.find((l) => l.title === title).x;
        assert.ok(Math.abs(at('高砂') - area.width / 2) < 10, `高砂が中央から ${at('高砂')}px`);
        assert.ok(at('<i>松</i>') < at('高砂') && at('高砂') < at('竹'));
        await page.waitForTimeout(1000);
        await shot(page, 'walk-seating');

        // W で前（高砂の方向、−Z）へ進む
        await holdUntil(page, 'KeyW', { below: first.pose.position.z - 0.3 });
        const forward = (await walk(page)).pose;
        assert.ok(Math.abs(forward.position.x - first.pose.position.x) < 0.01);
        assert.equal(forward.position.y, 1.2);
        // S で後ろへ下がる（会場の外へ出ないことは tests/unit/walk-tour.test.ts で確かめる）
        await holdUntil(page, 'KeyS', { above: forward.position.z + 0.1 });
        const back = (await walk(page)).pose;

        // ドラッグで見回す（位置は変わらない）
        await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
        await page.mouse.down();
        await page.mouse.move(area.x + area.width / 2 + 200, area.y + area.height / 2, {
          steps: 5,
        });
        await page.mouse.up();
        const turned = (await walk(page)).pose;
        assert.ok(Math.abs(turned.yaw - back.yaw) > 0.2, JSON.stringify(turned));
        assert.deepEqual(turned.position, back.position);

        // 通常表示では確認用の fps 表示は出さず、全画面ダイアログに縦スクロールバーも出ない
        assert.equal(await dialog.getByLabel('fps を表示（確認用）').count(), 0);
        const scrollState = await page.evaluate(() => {
          const d = document.querySelector('dialog[data-fullscreen]');
          return {
            dialogOverflowY: d ? d.scrollHeight > d.clientHeight : true,
            rootScrollbar: document.documentElement.clientWidth < window.innerWidth,
          };
        });
        assert.deepEqual(scrollState, { dialogOverflowY: false, rootScrollbar: false });
        // Esc で閉じて元の画面へ戻る
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'detached' });
        assert.equal(
          await page.evaluate(() => document.activeElement?.textContent),
          '3Dで歩く（試験）',
        );

        // デバッグ用パラメータ（?debug=1）があるときだけ fps の表示（確認用）を切り替えられる
        // 直前の重いソフトウェア描画が残ると同じページでは遷移が進まないので、ページごと作り直して開く
        await page.context().close();
        const debugPage = await newPage(plannerApi);
        await debugPage.goto(`${venueUrl}&debug=1`, {
          waitUntil: 'domcontentloaded',
          timeout: 120000,
        });
        await viewerReady(debugPage);
        await debugPage.getByRole('button', { name: '3Dで歩く（試験）' }).click();
        const debugDialog = debugPage.getByRole('dialog', { name: '3Dで歩く（試験）' });
        await debugDialog.waitFor();
        await debugPage.waitForFunction(
          () => document.querySelector('dialog [role=application]')?.walkTour?.loaded(),
          null,
          { timeout: 120000 },
        );
        // ソフトウェア描画はフレームが遅く、操作前の安定待ちが進まないので force
        await debugDialog.getByLabel('fps を表示（確認用）').check({ force: true });
        await debugDialog
          .locator('output')
          .filter({ hasText: /\d+\.\d fps（DPR [\d.]+）/ })
          .waitFor({ timeout: 120000 });
        await debugPage.keyboard.press('Escape');
        await debugDialog.waitFor({ state: 'detached' });

        // ソフトウェア描画は重いので、次の画面を開く前に閉じる
        await debugPage.context().close();

        // スマホ（DPR 3）で新郎新婦の演出の画面から: 演出ピンが重なり、描画は DPR 2 まで。
        // 二本指を置いている間は前へ進む
        const phone = await newPage(coupleApi, {
          ...devices['Pixel 7'],
          viewport: { width: 360, height: 480 },
        });
        await phone.goto('/mypage/stage?experimental=1');
        await viewerReady(phone);
        await phone.getByRole('button', { name: '3Dで歩く（試験）' }).click();
        await phone.waitForFunction(
          () => document.querySelector('dialog [role=application]')?.walkTour?.loaded(),
          null,
          { timeout: 120000 },
        );
        assert.equal(
          await phone.evaluate(() =>
            document.querySelector('dialog [role=application]').walkTour.pixelRatio(),
          ),
          2,
        );
        const { pose: before, labels: pinLabels } = await walk(phone);
        assert.ok(
          pinLabels.some((l) => l.kind === 'pin' && l.title === '高砂の装花'),
          JSON.stringify(pinLabels),
        );
        const box = await phone.getByRole('dialog').getByRole('application').boundingBox();
        const cdp = await phone.context().newCDPSession(phone);
        const fingers = [
          { x: box.x + box.width * 0.4, y: box.y + box.height / 2, id: 1 },
          { x: box.x + box.width * 0.6, y: box.y + box.height / 2, id: 2 },
        ];
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers });
        await poseUntil(phone, { below: before.position.z - 0.3 });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await shot(phone, 'walk-phone');

        // splat の無い会場ではボタンを出さない
        await db
          .prepare('UPDATE venue_halls SET splat_object_key=NULL,splat_size_bytes=NULL WHERE id=?')
          .bind(hall.id)
          .run();
        await phone.context().close();
        const plain = await newPage(plannerApi);
        await plain.goto(venueUrl);
        await viewerReady(plain);
        assert.equal(await plain.getByRole('button', { name: '3Dで歩く（試験）' }).count(), 0);
        assert.equal((await plannerApi.get(splatUrl)).status(), 404);
      } finally {
        await browser.close();
      }
    } finally {
      await db.batch([
        db.prepare('UPDATE wedding_cases SET hall_id=? WHERE id=?').bind(originalHall, ids.caseA),
        db.prepare('DELETE FROM stage_pins WHERE case_id=?').bind(ids.caseA),
        db.prepare('DELETE FROM stage_plans WHERE case_id=?').bind(ids.caseA),
      ]);
      await files.delete(key);
    }
  },
);
