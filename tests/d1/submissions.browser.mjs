// 提出物の確認と差し戻し（#354）: 新郎新婦が提出し、プランナーが /submissions で確認済にする、
// および不備を指摘して差し戻し、新郎新婦側に差し戻しが表示される。
// npm run dev:d1（:3104）を起動してから実行する。
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { chromium, request } from '@playwright/test';
import { getPlatformProxy } from 'wrangler';

const origin = 'http://127.0.0.1:3104';
const { users, ids } = JSON.parse(await readFile('.wrangler/app-local/credentials.json', 'utf8'));
const contexts = [];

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

const launch = () =>
  chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {}),
  });

/** 画面の例外と、外部への通信を記録する（外部への通信は止める）。 */
async function watch(page) {
  const errors = [];
  const external = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.protocol.startsWith('http') && url.origin !== origin) {
      external.push(url.origin);
      await route.abort();
    } else await route.continue();
  });
  return { errors, external };
}

/** プランナーがテキスト形式の宿題を1件作る。 */
async function addTextTask(planner, suffix) {
  const result = await planner.post(`/api/cases/${ids.caseA}/tasks`, {
    data: {
      title: `提出物検証 ${suffix}`,
      submissionFormat: 'text',
      description: 'D1ローカルの宿題',
      dueDate: '2027-05-20',
      importance: 'normal',
      isRequired: true,
      allowedFileTypes: [],
      options: {},
    },
  });
  assert.equal(result.status(), 201, await result.text());
  return (await result.json()).id;
}

async function latestSubmissionId(taskId) {
  const row = await withDb(async (db) =>
    (
      await db
        .prepare('SELECT id FROM task_submissions WHERE case_task_id=? AND is_latest=1')
        .bind(taskId)
        .first()
    ),
  );
  assert.ok(row, 'latest submission exists');
  return row.id;
}

/** 新郎新婦が宿題詳細でテキストを提出する。 */
async function submitAsCouple(page, answer) {
  await page.getByLabel('回答', { exact: true }).fill(answer);
  await page.getByRole('button', { name: '提出する', exact: true }).click();
  await page.waitForURL(/\/mypage\/tasks(?:\?submitted=[^&]+)?$/);
}

test(
  '新郎新婦が提出し、プランナーが /submissions で確認済にする',
  { timeout: 240000 },
  async () => {
    const suffix = `${Date.now() % 100000}-${randomUUID().slice(0, 8)}`;
    const answer = `提出内容${suffix}`;
    const couple = await login('coupleA');
    const planner = await login('plannerA');
    const taskId = await addTextTask(planner, suffix);
    const browser = await launch();
    try {
      const coupleContext = await browser.newContext({
        baseURL: origin,
        storageState: await couple.storageState(),
        viewport: { width: 1280, height: 1100 },
      });
      const page = await coupleContext.newPage();
      const coupleWatch = await watch(page);
      const staffContext = await browser.newContext({
        baseURL: origin,
        storageState: await planner.storageState(),
        viewport: { width: 1280, height: 1100 },
      });
      const staff = await staffContext.newPage();
      const staffWatch = await watch(staff);

      await page.goto(`/mypage/tasks/${taskId}`);
      await submitAsCouple(page, answer);
      const submissionId = await latestSubmissionId(taskId);

      // プランナーは提出物確認の一覧から詳細へ進み、確認済にする
      await staff.goto(`${origin}/submissions`);
      await staff.locator(`a[href="/submissions/${submissionId}"]`).click();
      await staff
        .getByRole('paragraph')
        .filter({ hasText: answer })
        .waitFor();
      await staff.getByRole('radio', { name: '確認済', exact: true }).check();
      await staff.getByRole('button', { name: '確定する', exact: true }).click();
      await staff.waitForURL(/\/submissions\?reviewed=[^&]+$/);
      await staff.getByText('確認結果を「確認済」で登録しました。').waitFor();

      // 新郎新婦側で確認済みになっている
      await page.goto(`/mypage/tasks/${taskId}`);
      await page
        .getByText('確認済みです。内容を変えたいときは「内容を変更する」を押してください。')
        .waitFor();
      await page.getByText(answer, { exact: true }).waitFor();

      assert.deepEqual([...staffWatch.errors, ...coupleWatch.errors], []);
      assert.deepEqual([...staffWatch.external, ...coupleWatch.external], []);
    } finally {
      await browser.close();
    }
  },
);

test(
  'プランナーが不備を指摘して差し戻すと、新郎新婦側に差し戻しが表示される',
  { timeout: 240000 },
  async () => {
    const suffix = `${Date.now() % 100000}-${randomUUID().slice(0, 8)}`;
    const answer = `提出内容${suffix}`;
    const defect = `不備の指摘${suffix}: 人数を追記してください`;
    const couple = await login('coupleA');
    const planner = await login('plannerA');
    const taskId = await addTextTask(planner, suffix);
    const browser = await launch();
    try {
      const coupleContext = await browser.newContext({
        baseURL: origin,
        storageState: await couple.storageState(),
        viewport: { width: 1280, height: 1100 },
      });
      const page = await coupleContext.newPage();
      const coupleWatch = await watch(page);
      const staffContext = await browser.newContext({
        baseURL: origin,
        storageState: await planner.storageState(),
        viewport: { width: 1280, height: 1100 },
      });
      const staff = await staffContext.newPage();
      const staffWatch = await watch(staff);

      await page.goto(`/mypage/tasks/${taskId}`);
      await submitAsCouple(page, answer);
      const submissionId = await latestSubmissionId(taskId);

      // プランナーは詳細で「不備あり」を選び、指摘を書いて確定する
      await staff.goto(`${origin}/submissions/${submissionId}`);
      await staff
        .getByRole('paragraph')
        .filter({ hasText: answer })
        .waitFor();
      await staff.getByRole('radio', { name: '不備あり', exact: true }).check();
      await staff.getByLabel('コメント', { exact: false }).fill(defect);
      await staff.getByRole('button', { name: '確定する', exact: true }).click();
      await staff.waitForURL(/\/submissions\?reviewed=[^&]+$/);
      await staff.getByText('確認結果を「不備あり」で登録しました。').waitFor();

      // 新郎新婦側に差し戻しが表示される
      await page.goto(`/mypage/tasks/${taskId}`);
      await page.getByText('プランナーからのご連絡').waitFor();
      await page.getByText(defect, { exact: true }).waitFor();

      assert.deepEqual([...staffWatch.errors, ...coupleWatch.errors], []);
      assert.deepEqual([...staffWatch.external, ...coupleWatch.external], []);
    } finally {
      await browser.close();
    }
  },
);
