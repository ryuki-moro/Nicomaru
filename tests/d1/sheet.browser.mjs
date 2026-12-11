import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, request } from '@playwright/test';

const origin = 'http://127.0.0.1:3104';
const { users, ids } = JSON.parse(await readFile('.wrangler/app-local/credentials.json', 'utf8'));

/** 画面の「前回の記録」と同じ形（JSTの YYYY/MM/DD HH:mm）。 */
const jstMinute = (date) =>
  new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);

test(
  'Issue #355: 準備シートを開いて記録し、再読込後も残り、印刷用表示に主要項目が出る',
  { timeout: 120_000 },
  async () => {
    const planner = await request.newContext({
      baseURL: origin,
      extraHTTPHeaders: { Origin: origin },
      timeout: 120_000,
    });
    const login = await planner.post('/api/auth/password-login', { data: users.plannerA });
    assert.equal(login.status(), 200, 'login plannerA');

    // シートの「これからご提出いただくもの」に載る、この試験だけのやることを作る。
    const title = `Issue 355 準備シート確認 ${Date.now()}`;
    const taskResponse = await planner.post(`/api/cases/${ids.caseA}/tasks`, {
      data: {
        title,
        submissionFormat: 'text',
        description: 'ブラウザ回帰試験',
        // 期限を過ぎたやること。紙には期限の日付だけを出し、超過日数は出さない（#532）
        dueDate: '2020-01-01',
        importance: 'normal',
        isRequired: true,
        allowedFileTypes: [],
        options: {},
      },
    });
    assert.equal(taskResponse.status(), 201, await taskResponse.text());

    const browser = await chromium.launch({
      headless: true,
      ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
        ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
        : {}),
    });

    try {
      const context = await browser.newContext({ storageState: await planner.storageState() });
      const page = await context.newPage();
      page.setDefaultTimeout(120_000);

      // 案件詳細から準備シートを開く。
      await page.goto(`${origin}/cases/${ids.caseA}`);
      await page
        .getByRole('link', { name: /準備シート/ })
        .first()
        .click();
      await page.waitForURL(`${origin}/cases/${ids.caseA}/sheet`);
      const heading = page.getByRole('heading', { level: 1, name: /打ち合わせ前準備シート$/ });
      await heading.waitFor();
      const sheetTitle = (await heading.innerText()).trim();
      await page.getByRole('cell', { name: title, exact: true }).waitFor();
      assert.equal(await page.getByText('日超過').count(), 0, '超過日数を出さない');

      // 記録すると、再読込後も「前回の記録」に記録した時刻が残る。
      const before = jstMinute(new Date());
      await page.getByRole('button', { name: 'この内容を記録する', exact: true }).click();
      await page.getByRole('status').filter({ hasText: '最新の内容を記録しました。' }).waitFor();
      const after = jstMinute(new Date());
      await page.reload();
      const lastRecorded = page.getByText(/^前回の記録: /);
      await lastRecorded.waitFor();
      const recordedAt = (await lastRecorded.innerText()).replace('前回の記録: ', '').trim();
      assert.ok(
        recordedAt === before || recordedAt === after,
        `前回の記録が記録した時刻になる（${recordedAt}、期待 ${before} か ${after}）`,
      );

      // 画面では紙用の見出しは出ず、操作ボタンが出る。
      const printHeading = page.getByRole('heading', { level: 2, name: sheetTitle, exact: true });
      assert.equal(await printHeading.isVisible(), false, '画面では紙用の見出しを出さない');
      assert.ok(await page.getByRole('button', { name: '印刷する', exact: true }).isVisible());

      // 印刷用の表示: 操作部分は消え、シートの主要項目が出る。
      await page.emulateMedia({ media: 'print' });
      assert.ok(await printHeading.isVisible(), '紙にはシートの見出しが出る');
      for (const name of ['印刷する', 'この内容を記録する']) {
        assert.equal(
          await page.getByRole('button', { name, exact: true }).isVisible(),
          false,
          `印刷では「${name}」を出さない`,
        );
      }
      assert.equal(await heading.isVisible(), false, '印刷では画面用の見出しを出さない');
      for (const label of ['案件番号', '挙式日', 'プラン', '担当', '会場', '人数', '作成日']) {
        assert.ok(
          await page.locator('article.sheet dt').getByText(label, { exact: true }).isVisible(),
          `印刷に「${label}」が出る`,
        );
      }
      for (const section of ['やることの進み具合', '打ち合わせメモ']) {
        assert.ok(
          await page.getByRole('heading', { level: 3, name: section, exact: true }).isVisible(),
          `印刷に「${section}」が出る`,
        );
      }
      assert.ok(
        await page.getByRole('cell', { name: title, exact: true }).isVisible(),
        '印刷に未提出のやることが出る',
      );

      await context.close();
    } finally {
      await browser.close();
      await planner.dispose();
    }
  },
);
