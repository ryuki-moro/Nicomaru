import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { chromium, request } from '@playwright/test';

const origin = 'http://127.0.0.1:3104';
const { users, ids } = JSON.parse(await readFile('.wrangler/app-local/credentials.json', 'utf8'));

test(
  'Issue #300: 提出済みのファイル宿題で、提出済みの添付と差し替え候補を分けて再提出する',
  { timeout: 120_000 },
  async () => {
    const contexts = [];
    const login = async (name) => {
      const context = await request.newContext({
        baseURL: origin,
        extraHTTPHeaders: { Origin: origin },
        timeout: 120_000,
      });
      contexts.push(context);
      const response = await context.post('/api/auth/password-login', { data: users[name] });
      assert.equal(response.status(), 200, `login ${name}`);
      return context;
    };

    const planner = await login('plannerA');
    const couple = await login('coupleA');
    const taskResponse = await planner.post(`/api/cases/${ids.caseA}/tasks`, {
      data: {
        title: 'Issue 300 再提出確認',
        submissionFormat: 'file',
        description: 'ブラウザ回帰試験',
        dueDate: '2027-05-20',
        importance: 'normal',
        isRequired: true,
        allowedFileTypes: ['png'],
        options: {},
      },
    });
    assert.equal(taskResponse.status(), 201, await taskResponse.text());
    const taskId = (await taskResponse.json()).id;
    const browser = await chromium.launch({
      headless: true,
      ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
        ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
        : {}),
    });

    try {
      const browserContext = await browser.newContext({
        storageState: await couple.storageState(),
        viewport: { width: 390, height: 844 },
      });
      const page = await browserContext.newPage();
      page.setDefaultTimeout(120_000);
      await mkdir('docs/ui-review/issue-300', { recursive: true });
      const status = page.locator('[aria-live="polite"]');
      const png = (name) => ({
        name,
        mimeType: 'image/png',
        buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      });
      const detail = `${origin}/mypage/tasks/${taskId}`;
      const submitted = /\/mypage\/tasks(?:\?submitted=[^&]+)?$/;

      // 初回提出: 既存の形式・容量チェックが働き、ボタンは「提出する」。
      await page.goto(detail);
      assert.equal(await page.getByRole('button', { name: '再提出する', exact: true }).count(), 0);
      await page.locator('#answer-file').setInputFiles({
        name: 'wrong.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('x'),
      });
      await page.getByRole('button', { name: '提出する', exact: true }).click();
      await page.getByText('png のファイルを選んでください', { exact: true }).waitFor();
      await page.locator('#answer-file').setInputFiles({
        name: 'large.png',
        mimeType: 'image/png',
        buffer: Buffer.alloc(5 * 1024 * 1024 + 1, 1),
      });
      await page.getByRole('button', { name: '提出する', exact: true }).click();
      await page.getByText('ファイルは1件5MBまでにしてください', { exact: true }).waitFor();
      await page.locator('#answer-file').setInputFiles(png('initial.png'));
      await page.getByRole('button', { name: '提出する', exact: true }).click();
      await page.waitForURL(submitted);

      // 提出済み: 添付名は1か所だけ、主ボタンは「再提出する」。
      await page.goto(detail);
      await page.getByText('提出済みの添付: initial.png', { exact: true }).waitFor();
      assert.equal(await page.getByText('initial.png', { exact: false }).count(), 1);
      assert.equal(await page.getByText('現在の添付', { exact: false }).count(), 0);
      assert.equal(await page.getByRole('button', { name: '提出する', exact: true }).count(), 0);
      await page.getByRole('button', { name: '再提出する', exact: true }).waitFor();
      await page.screenshot({ path: 'docs/ui-review/issue-300/submitted.png', fullPage: true });

      // 差し替え候補を選んでも、確定するまで提出済みの添付は変わらない。
      await page.locator('#answer-file').setInputFiles(png('replacement.png'));
      assert.match(await status.innerText(), /^差し替え候補: replacement\.png/);
      await page
        .getByText('提出済みの添付: initial.png（「再提出する」を押すまで変わりません）', {
          exact: true,
        })
        .waitFor();
      await page.screenshot({ path: 'docs/ui-review/issue-300/candidate.png', fullPage: true });
      await page.reload();
      await page.getByText('提出済みの添付: initial.png', { exact: true }).waitFor();

      // 差し替えにも形式チェックが働く。
      await page.locator('#answer-file').setInputFiles({
        name: 'wrong.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('x'),
      });
      await page.getByRole('button', { name: '再提出する', exact: true }).click();
      await page.getByText('png のファイルを選んでください', { exact: true }).waitFor();

      // 再提出すると新しい添付名が提出済みとして見える。
      await page.locator('#answer-file').setInputFiles(png('replacement.png'));
      await page.getByRole('button', { name: '再提出する', exact: true }).click();
      await page.waitForURL(submitted);
      await page.goto(detail);
      await page.getByText('提出済みの添付: replacement.png', { exact: true }).waitFor();
      assert.equal(await page.getByText('initial.png', { exact: false }).count(), 0);
      await page.screenshot({ path: 'docs/ui-review/issue-300/resubmitted.png', fullPage: true });
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(scrollWidth <= 390, `横スクロールが出ない（${scrollWidth}px）`);

      await browserContext.close();
    } finally {
      await browser.close();
      await Promise.all(contexts.map((context) => context.dispose()));
    }
  },
);
