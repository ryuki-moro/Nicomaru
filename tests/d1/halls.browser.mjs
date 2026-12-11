// 会場（ホール）の登録と、案件の会場設定・席次の会場図（#412）。npm run dev:d1（:3104）を起動してから実行する。
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, request } from '@playwright/test';
import { getPlatformProxy } from 'wrangler';

const origin = 'http://127.0.0.1:3104';
const { users, ids } = JSON.parse(await readFile('.wrangler/app-local/credentials.json', 'utf8'));
const contexts = [];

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

const layout = (name) => ({
  name,
  hallShape: 'wide',
  tables: [{ name: '卓A', capacity: 8, shape: 'round', scale: 1, x: 0.3, y: 0.5, allowedTags: [] }],
});

test(
  '会場を登録し、案件に設定すると席次の会場図が実寸の縦横比になる',
  { timeout: 180000 },
  async () => {
    const name = `検証ホール${Date.now() % 100000}`;
    const plannerApi = await login('plannerA');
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
      });
      const page = await context.newPage();

      // ナビの「会場」から自分の式場の会場一覧へ
      await page.goto('/halls');
      await page.waitForURL(`**/venues/${ids.venueA}/halls`);
      await page.getByRole('button', { name: '会場を追加' }).click();
      await page.getByLabel('会場名（必須）').fill(name);
      await page.getByLabel('幅（左右・必須）').fill('20');
      await page.getByLabel('奥行き（高砂から入口・必須）').fill('10');
      await page.getByRole('button', { name: '登録する' }).click();
      await page
        .getByRole('status')
        .filter({ hasText: `「${name}」を登録しました。` })
        .waitFor();

      // 案件の編集で会場を選ぶ
      await page.goto(`/cases/${ids.caseA}/edit`);
      await page.getByLabel('会場（任意）').selectOption({ label: name });
      await page.getByRole('button', { name: '更新する' }).click();
      await page.waitForURL((url) => url.pathname === `/cases/${ids.caseA}`);

      assert.equal(
        (
          await plannerApi.post(`/api/cases/${ids.caseA}/seating-layouts`, { data: layout('実寸') })
        ).status(),
        201,
      );
      await page.goto(`/cases/${ids.caseA}`);
      const map = page.getByRole('group', { name: '会場図（横型）' });
      assert.equal(await map.evaluate((el) => el.style.aspectRatio), '20 / 10');

      // 会場が未設定の案件は今までどおり
      const planner2Api = await login('plannerA2');
      assert.equal(
        (
          await planner2Api.post(`/api/cases/${ids.caseA2}/seating-layouts`, {
            data: layout('比較'),
          })
        ).status(),
        201,
      );
      const context2 = await browser.newContext({
        baseURL: origin,
        storageState: await planner2Api.storageState(),
      });
      const page2 = await context2.newPage();
      await page2.goto(`/cases/${ids.caseA2}`);
      assert.equal(
        await page2
          .getByRole('group', { name: '会場図（横型）' })
          .evaluate((el) => el.style.aspectRatio),
        '3 / 2',
      );
    } finally {
      await browser.close();
    }
  },
);

test(
  '他の式場の職員・新郎新婦は会場を登録できず、Origin の無い更新は断る',
  { timeout: 60000 },
  async () => {
    const data = {
      name: '不正',
      hallShape: 'wide',
      widthM: 10,
      depthM: 10,
      takasagoX: 0.5,
      takasagoY: 0.04,
      active: true,
    };
    for (const name of ['plannerB', 'coupleA'])
      assert.equal(
        (await (await login(name)).post(`/api/venues/${ids.venueA}/halls`, { data })).status(),
        403,
        name,
      );
    const admin = await login('adminA');
    assert.equal(
      (
        await admin.post(`/api/venues/${ids.venueA}/halls`, {
          data,
          headers: { Origin: 'https://evil.example' },
        })
      ).status(),
      403,
    );
  },
);
