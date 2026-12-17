// ゲストの出欠回答で送信に失敗したとき、最初のエラー欄へ移ること（#750）。npm run dev:d1（:3104）を起動してから実行する。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, request } from '@playwright/test';

const origin = 'http://127.0.0.1:3104';
const { users, ids } = JSON.parse(await readFile('.wrangler/app-local/credentials.json', 'utf8'));

test(
  '記入漏れのまま送ると最初のエラー欄へ移り、直している間は動かない',
  { timeout: 180000 },
  async () => {
    const couple = await request.newContext({
      baseURL: origin,
      extraHTTPHeaders: { Origin: origin },
    });
    const browser = await chromium.launch({
      headless: true,
      ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
        ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
        : {}),
    });
    try {
      const login = await couple.post('/api/auth/password-login', { data: users.coupleA });
      assert.equal(login.status(), 200);
      const { url } = await (await couple.post(`/api/cases/${ids.caseA}/guest-form`)).json();
      const page = await browser.newPage({ viewport: { width: 390, height: 664 } });
      await page.goto(origin + new URL(url).pathname);
      const send = page.getByRole('button', { name: '回答を送信する', exact: true });
      const arrivesAt = async (field) => {
        await page.waitForFunction(
          (el) => {
            const { top, bottom } = el.getBoundingClientRect();
            return document.activeElement === el && top >= 0 && bottom <= window.innerHeight;
          },
          await field.elementHandle(),
        );
      };

      // サーバーの検査で落ちたとき。選択式の欄は最初の選択肢へ移る
      const attend = page.getByRole('radio', { name: 'ご出席', exact: true });
      await send.click();
      await arrivesAt(attend);

      // 1つ直しても、次のエラー欄へ勝手に移らない
      await attend.check();
      await page.getByText('ご出席・ご欠席を選択してください').waitFor({ state: 'detached' });
      assert.ok(await attend.evaluate((el) => document.activeElement === el));

      // 送信前の検査で落ちたとき
      await page.getByRole('checkbox', { name: '食物アレルギー・食べられないものがある' }).check();
      await send.click();
      const allergy = page.getByLabel('内容（食材と症状の程度など）');
      await arrivesAt(allergy);
      // 移った先で、エラーの理由も読み上げられる
      const reason = await allergy.getAttribute('aria-describedby');
      assert.equal(
        await page.locator(`[id="${reason}"]`).innerText(),
        'アレルギーの内容をご記入ください',
      );
    } finally {
      await browser.close();
      await couple.dispose();
    }
  },
);
