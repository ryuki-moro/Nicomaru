// システム管理者の式場登録・変更と、式場管理者のプランナー登録（#356）。npm run dev:d1（:3104）を起動してから実行する。
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { chromium, request } from '@playwright/test';
import { getPlatformProxy } from 'wrangler';

const origin = 'http://127.0.0.1:3104';
const { users } = JSON.parse(await readFile('.wrangler/app-local/credentials.json', 'utf8'));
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

test(
  'システム管理者が式場を登録・変更し、再読み込みしても変更が残る',
  { timeout: 180000 },
  async () => {
    const suffix = randomBytes(3).toString('hex').toUpperCase();
    const code = `ADM${suffix}`;
    const name = `検証式場${suffix}`;
    const renamed = `${name}（改）`;
    const system = await login('system');
    const browser = await launch();
    try {
      const context = await browser.newContext({
        baseURL: origin,
        storageState: await system.storageState(),
      });
      const page = await context.newPage();
      const { errors, external } = await watch(page);

      // 式場一覧の「新規登録」から登録する
      await page.goto('/venues');
      await page.getByRole('link', { name: '新規登録', exact: true }).click();
      await page.waitForURL('**/venues/new');
      await page.getByLabel('式場名（必須）').fill(name);
      await page.getByLabel(/^式場コード（必須/).fill(code);
      await page.getByLabel('式場代表メール（任意）').fill(`${code.toLowerCase()}@example.test`);
      await page.getByRole('button', { name: '登録する', exact: true }).click();
      await page.getByRole('heading', { name: '式場を登録しました', exact: true }).waitFor();
      await page.getByRole('link', { name: 'この式場を開く', exact: true }).click();
      await page.waitForURL(/\/venues\/[0-9a-f-]{36}$/);
      await page.getByRole('heading', { name, exact: true, level: 1 }).waitFor();

      // 式場情報を変更する
      const form = page.getByRole('form', { name: '式場の変更' });
      assert.equal(await form.getByLabel('式場コード（変更不可）').inputValue(), code);
      await form.getByLabel('式場名（必須）').fill(renamed);
      await form
        .getByLabel('式場代表メール（任意）')
        .fill(`${code.toLowerCase()}-new@example.test`);
      await form.getByRole('checkbox', { name: '利用中' }).uncheck();
      await form.getByRole('button', { name: '変更を保存', exact: true }).click();
      // 停止して保存する前に、影響する人数と案件数を示す確認が出る
      await form.getByRole('alert').filter({ hasText: '職員0人と新郎新婦0人' }).waitFor();
      await form.getByRole('button', { name: '停止して保存', exact: true }).click();
      await form.getByRole('status').filter({ hasText: '変更を保存しました。' }).waitFor();

      // 再読み込みしても変更が残る
      await page.reload();
      await page.getByRole('heading', { name: renamed, exact: true, level: 1 }).waitFor();
      const reloaded = page.getByRole('form', { name: '式場の変更' });
      assert.equal(await reloaded.getByLabel('式場名（必須）').inputValue(), renamed);
      assert.equal(
        await reloaded.getByLabel('式場代表メール（任意）').inputValue(),
        `${code.toLowerCase()}-new@example.test`,
      );
      assert.equal(await reloaded.getByRole('checkbox', { name: '利用中' }).isChecked(), false);
      assert.deepEqual(errors, []);
      assert.deepEqual(external, []);
    } finally {
      await browser.close();
    }
  },
);

test(
  '式場管理者がプランナーを登録し、そのプランナーがログインできる',
  { timeout: 180000 },
  async () => {
    const email = `planner-${randomUUID()}@example.test`;
    const displayName = `検証 ${randomBytes(2).toString('hex')}`;
    const password = `Pw-${randomBytes(12).toString('base64url')}`;
    const admin = await login('adminA');
    const browser = await launch();
    try {
      const context = await browser.newContext({
        baseURL: origin,
        storageState: await admin.storageState(),
      });
      const page = await context.newPage();
      const { errors, external } = await watch(page);

      // 利用者登録（式場管理者が登録するとプランナーになる）
      await page.goto('/users/new');
      // 記入漏れのまま送ると、最初のエラー欄へ移る（#750）
      const submit = page.getByRole('button', { name: '登録して案内メールを送る', exact: true });
      await submit.click();
      await page.waitForFunction(() => document.activeElement?.id === 'user-name');
      await page.getByLabel('氏名（必須）').fill(displayName);
      await page.getByLabel('メールアドレス（必須）').fill(email);
      await page.getByLabel(/^電話番号（任意/).fill('090-1234-5678');
      await submit.click();
      await page.getByRole('heading', { name: '登録が完了しました', exact: true }).waitFor();
      await page
        .getByText(`${displayName} さん（${email}）をプランナーとして登録しました。`)
        .waitFor();

      // 初回パスワード設定リンクはローカル受信箱に入る
      const mail = (await (await admin.get('/api/dev/mailbox')).json()).messages.find(
        (m) => m.kind === 'password' && m.email === email,
      );
      assert.ok(mail?.url, '初回パスワード設定リンク');

      // 未設定のうちはログインできない
      const anonymous = await request.newContext({
        baseURL: origin,
        extraHTTPHeaders: { Origin: origin },
      });
      contexts.push(anonymous);
      assert.equal(
        (await anonymous.post('/api/auth/password-login', { data: { email, password } })).status(),
        401,
      );

      // 新しいプランナーとして、別のブラウザでパスワードを設定してログインする
      const plannerContext = await browser.newContext({ baseURL: origin });
      const planner = await plannerContext.newPage();
      const plannerWatch = await watch(planner);
      await planner.goto(mail.url.replace(/^https?:\/\/[^/]+/, origin));
      await planner.getByRole('heading', { name: 'パスワードの初期設定', exact: true }).waitFor();
      await planner.getByLabel(/^新しいパスワード（\d+文字以上）/).fill(password);
      await planner.getByLabel('新しいパスワード（確認）').fill(password);
      await planner
        .getByRole('button', { name: 'パスワードを設定してログインへ', exact: true })
        .click();
      await planner.waitForURL('**/login/staff?reset=done');
      // 設定したアカウントのメールアドレスが入った状態で出る（#783）。入るのを待てば画面の準備も済んでいる
      await planner.waitForFunction(
        (value) => document.querySelector('#login-email')?.value === value,
        email,
      );
      await planner.getByLabel('パスワード', { exact: true }).fill(password);
      await planner.getByRole('button', { name: 'パスワードでログイン', exact: true }).click();
      await planner.waitForURL('**/cases');
      await planner.getByRole('heading', { name: '案件一覧', exact: true }).waitFor();
      // 登録した本人としてログインしている
      // （ヘッダーは立場の札と氏名を別々に出し、title に「立場として操作中（…） / 氏名」が入る）
      await planner
        .locator(`[title^="プランナーとして操作中"][title$=" / ${displayName}"]`)
        .first()
        .waitFor({ state: 'attached' });
      await planner.getByText(displayName, { exact: true }).first().waitFor();

      assert.deepEqual([...errors, ...plannerWatch.errors], []);
      assert.deepEqual([...external, ...plannerWatch.external], []);
    } finally {
      await browser.close();
    }
  },
);
