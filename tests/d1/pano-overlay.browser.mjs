// 高砂タップでの向きの補正と、席次の卓を360度写真に重ねる表示（#415）。npm run dev:d1（:3104）を起動してから実行する。
// SCREENSHOT_DIR を指定すると、卓が重なった画面をそこへ保存する。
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

test(
  '高砂をタップすると向きが保存され、席次の卓名・ゲスト名が写真に重なる',
  { timeout: 300000 },
  async () => {
    const plannerApi = await login('plannerA');
    const coupleApi = await login('coupleA');
    // デモの会場（demo/venue-360）と同じ実寸・高砂
    const hall = await (
      await plannerApi.post(`/api/venues/${ids.venueA}/halls`, {
        data: {
          name: `重ね${Date.now() % 100000}`,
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
    const panorama = await (
      await plannerApi.post(base, {
        data: await readFile('demo/venue-360/panoramas/center-normal.webp'),
        headers: { 'content-type': 'image/webp' },
      })
    ).json();
    const patched = await plannerApi.patch(`${base}/${panorama.id}`, {
      data: { x: 0.5, y: 0.57, heightM: 1.2, capturedAt: null, active: true },
    });
    assert.equal(patched.status(), 200);
    // 照明の切り替え（#419）で卓が残ることを見るため、同じ地点に披露宴照明の写真を足す
    assert.equal(
      (
        await plannerApi.put(`${base}/${panorama.id}/photos/reception`, {
          data: await readFile('demo/venue-360/panoramas/center-reception.webp'),
          headers: { 'content-type': 'image/webp' },
        })
      ).status(),
      200,
    );
    // 範囲外の向きと、他の式場の人の保存は断る
    assert.equal(
      (
        await plannerApi.put(`${base}/${panorama.id}/yaw-offset`, { data: { yawOffset: 4 } })
      ).status(),
      400,
    );
    assert.equal(
      (
        await (
          await login('plannerB')
        ).put(`${base}/${panorama.id}/yaw-offset`, {
          data: { yawOffset: 0 },
        })
      ).status(),
      403,
    );
    await db
      .prepare('UPDATE wedding_cases SET hall_id=? WHERE id=?')
      .bind(hall.id, ids.caseA)
      .run();

    // 配置パターン2つ（1つは送る）。卓はデモの会場の円卓と同じ位置
    const xs = [0.16, 0.38, 0.62, 0.84];
    const tables = (prefix) =>
      [0.4, 0.74].flatMap((y, row) =>
        xs.map((x, i) => ({
          name: `${prefix}${row * 4 + i + 1}`,
          capacity: 8,
          shape: 'round',
          x,
          y,
          allowedTags: [],
        })),
      );
    const layoutUrl = `/api/cases/${ids.caseA}/seating-layouts`;
    const created = async (name, prefix) => {
      const response = await plannerApi.post(layoutUrl, {
        data: { name, hallShape: 'wide', tables: tables(prefix) },
      });
      assert.equal(response.status(), 201, name);
      return (await response.json()).id;
    };
    const chartLayout = await created('重ね表示の配置', '卓');
    await created('別の配置', '別');
    assert.equal(
      (await plannerApi.patch(`${layoutUrl}/${chartLayout}`, { data: { offered: true } })).status(),
      204,
    );

    // ゲスト1名（回答URLから答え、新郎新婦が確認済みにする）を1卓目へ
    const guestName = `重ね確認${Date.now() % 100000}`;
    const { url } = await (await coupleApi.post(`/api/cases/${ids.caseA}/guest-form`)).json();
    const rsvp = await coupleApi.post(`/api/rsvp/${new URL(url).pathname.split('/').pop()}`, {
      data: {
        attending: true,
        guestSide: 'groom',
        relationship: 'friend',
        postalCode: '100-0005',
        address: '東京都千代田区丸の内1-1-1',
        guests: [
          {
            fullName: guestName,
            kana: 'かさね',
            ageCategory: 'adult',
            gender: 'unspecified',
            allergyNote: '',
            assistanceNeeds: [],
            assistanceNote: '',
          },
        ],
      },
    });
    assert.ok(rsvp.ok(), `rsvp ${rsvp.status()}`);
    const { id: guestId } = await db
      .prepare('SELECT id FROM case_guests WHERE case_id=? ORDER BY created_at DESC LIMIT 1')
      .bind(ids.caseA)
      .first();
    assert.equal(
      (
        await coupleApi.patch(`/api/cases/${ids.caseA}/guests/${guestId}`, {
          data: { checked: true },
        })
      ).status(),
      204,
    );
    const { id: firstTable } = await db
      .prepare('SELECT id FROM seating_tables WHERE layout_id=? ORDER BY sort_order LIMIT 1')
      .bind(chartLayout)
      .first();
    // 他の検証で席次が提出済みのこともあるので、作成中に戻してから保存する
    await db
      .prepare("UPDATE seating_charts SET status='draft' WHERE case_id=?")
      .bind(ids.caseA)
      .run();
    const chart = await db
      .prepare('SELECT version FROM seating_charts WHERE case_id=?')
      .bind(ids.caseA)
      .first();
    const saved = await coupleApi.put(`/api/cases/${ids.caseA}/seating-chart`, {
      data: {
        layoutId: chartLayout,
        version: chart?.version ?? 0,
        assignments: [{ guestId, tableId: firstTable }],
      },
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

      // 高砂タップ: 写真の中心（向き 0）をタップすると、真正面に高砂がある地点なので yaw_offset は 0 に近い
      await db.prepare('UPDATE hall_panoramas SET yaw_offset=1 WHERE id=?').bind(panorama.id).run();
      await page.goto(`/venues/${ids.venueA}/halls/${hall.id}`);
      await page.getByRole('button', { name: '向きを合わせる' }).click();
      await viewerReady(page);
      const viewer = page.getByRole('application');
      // 2カラム配置では画面の下側に出るので、mouse.click が届くよう先にスクロールしておく
      await viewer.scrollIntoViewIfNeeded();
      const box = await viewer.boundingBox();
      // 表示の中心 = 会場図の向き 0。保存前の yaw_offset 1 から、写真上の向き 1 をタップしたことになる
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.getByRole('status').filter({ hasText: '向きを保存しました' }).waitFor();
      const { yaw_offset: yaw } = await db
        .prepare('SELECT yaw_offset FROM hall_panoramas WHERE id=?')
        .bind(panorama.id)
        .first();
      assert.ok(Math.abs(yaw - 1) < 0.02, `yaw_offset ${yaw}`);
      await db.prepare('UPDATE hall_panoramas SET yaw_offset=0 WHERE id=?').bind(panorama.id).run();

      // 席次の確認から「360度で見る」。席次の配置パターンが選ばれ、卓名とゲスト名が重なる
      await page.goto(`/cases/${ids.caseA}`);
      await page.getByRole('link', { name: '360度で見る' }).click();
      await page.waitForURL(`**/cases/${ids.caseA}/venue`);
      await viewerReady(page);
      const markers = page.locator('.seat-marker');
      // 画面の外にある卓の名札は隠れているので、置かれたことだけを待つ
      await markers.filter({ hasText: guestName }).waitFor({ state: 'attached' });
      assert.equal(await markers.count(), 9, '卓8つと高砂');
      assert.match(
        (await markers.filter({ hasText: '卓1' }).textContent()) ?? '',
        new RegExp(guestName),
      );
      // 正面（高砂の方向）の印は画面の中央付近にある
      const takasago = await markers.filter({ hasText: '高砂' }).boundingBox();
      const area = await page.getByRole('application').boundingBox();
      assert.ok(Math.abs(takasago.x + takasago.width / 2 - (area.x + area.width / 2)) < 10);
      await shot(page, 'staff-venue-seating');

      // 照明を切り替えても、卓の印はそのまま同じ場所に残る（#419）
      await page
        .getByRole('group', { name: '照明' })
        .getByRole('button', { name: '披露宴' })
        .click();
      await page.waitForFunction(() => {
        const viewer = document.querySelector('.venue-tour').photoSphereViewer;
        return (
          viewer.config.panorama.includes('variant=reception') &&
          viewer.state.loadingPromise === null
        );
      });
      assert.equal(await markers.count(), 9, '卓8つと高砂');
      // ボタンを押すと画面がスクロールするので、写真の枠からの位置で比べる
      const takasagoAfter = await markers.filter({ hasText: '高砂' }).boundingBox();
      const areaAfter = await page.getByRole('application').boundingBox();
      const moved = [
        takasagoAfter.x - areaAfter.x - (takasago.x - area.x),
        takasagoAfter.y - areaAfter.y - (takasago.y - area.y),
      ];
      assert.ok(
        moved.every((d) => Math.abs(d) < 1),
        `高砂の印が動かない（ずれ ${moved}）`,
      );
      await shot(page, 'staff-venue-seating-reception');

      // 別の配置パターンに切り替えると、その卓名になり、ゲスト名は出さない
      await page.getByLabel('配置パターン').selectOption({ label: '別の配置' });
      await markers.filter({ hasText: '別1' }).waitFor({ state: 'attached' });
      assert.equal(await markers.filter({ hasText: guestName }).count(), 0);
      assert.equal(await markers.count(), 9);

      // 新郎新婦も席次の画面から開ける。送っていない配置パターンは選べない
      const couplePage = await (
        await browser.newContext({
          baseURL: origin,
          storageState: await coupleApi.storageState(),
          viewport: { width: 1200, height: 900 },
        })
      ).newPage();
      await couplePage.goto('/mypage/seating');
      await couplePage.getByRole('link', { name: /360度で見る/ }).click();
      await couplePage.waitForURL(`**/mypage/venue?layout=${chartLayout}`);
      await viewerReady(couplePage);
      await couplePage
        .locator('.seat-marker')
        .filter({ hasText: guestName })
        .waitFor({ state: 'attached' });
      assert.equal(
        await couplePage.locator('#seating-tour-layout option', { hasText: '別の配置' }).count(),
        0,
      );
      await shot(couplePage, 'couple-venue-seating');
    } finally {
      await browser.close();
    }
  },
);
