// 席次づくり（#353）: プランナーが配置パターンを送り、新郎新婦が席次を作って提出し、プランナーが差し戻し・承認する。
// npm run dev:d1（:3104）を起動してから実行する。SCREENSHOT_DIR を指定すると途中の画面を保存する。
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, request } from '@playwright/test';
import { getPlatformProxy } from 'wrangler';

const origin = 'http://127.0.0.1:3104';
const { users, ids } = JSON.parse(await readFile('.wrangler/app-local/credentials.json', 'utf8'));
const contexts = [];
const shot = (page, name) =>
  process.env.SCREENSHOT_DIR
    ? page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/${name}.png`, fullPage: true })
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

const person = (fullName) => ({
  fullName,
  kana: 'せきじ',
  ageCategory: 'adult',
  gender: 'unspecified',
  allergyNote: '',
  assistanceNeeds: [],
  assistanceNote: '',
});

/**
 * caseA の席次・配置パターン・ゲストを空にし、確認済みの出席者を3名入れる。
 * ゲストの出欠は別の検証の範囲なので、回答 URL と API で用意する。
 */
async function prepareGuests(couple, suffix) {
  await withDb((db) =>
    db.batch([
      db.prepare('DELETE FROM seating_charts WHERE case_id=?').bind(ids.caseA),
      db.prepare('DELETE FROM seating_layouts WHERE case_id=?').bind(ids.caseA),
      db.prepare('DELETE FROM case_guests WHERE case_id=?').bind(ids.caseA),
    ]),
  );
  const { url } = await (await couple.post(`/api/cases/${ids.caseA}/guest-form`)).json();
  const token = new URL(url).pathname.split('/').pop();
  const names = [`新婦友人${suffix}`, `新郎友人${suffix}`, `新郎同僚${suffix}`];
  for (const [i, name] of names.entries()) {
    const rsvp = await couple.post(`/api/rsvp/${token}`, {
      data: {
        attending: true,
        guestSide: i === 0 ? 'bride' : 'groom',
        relationship: i === 2 ? 'colleague' : 'friend',
        postalCode: '100-0005',
        address: '東京都千代田区丸の内1-1-1',
        guests: [person(name)],
      },
    });
    assert.ok(rsvp.ok(), `rsvp ${rsvp.status()}`);
  }
  const rows = await withDb(
    async (db) =>
      (await db.prepare('SELECT id FROM case_guests WHERE case_id=?').bind(ids.caseA).all())
        .results,
  );
  assert.equal(rows.length, 3);
  for (const { id } of rows) {
    const checked = await couple.patch(`/api/cases/${ids.caseA}/guests/${id}`, {
      data: { checked: true },
    });
    assert.equal(checked.status(), 204);
  }
  return names;
}

test(
  'プランナーが配置を送り、新郎新婦が席次を作って提出し、差し戻しを直して再提出すると承認できる',
  { timeout: 300000 },
  async () => {
    const suffix = `${Date.now() % 100000}`;
    const couple = await login('coupleA');
    const planner = await login('plannerA');
    const [bride, groom, colleague] = await prepareGuests(couple, suffix);
    const layoutName = `検証の配置${suffix}`;
    const browser = await launch();
    try {
      const staffContext = await browser.newContext({
        baseURL: origin,
        storageState: await planner.storageState(),
        viewport: { width: 1280, height: 1100 },
      });
      const staff = await staffContext.newPage();
      const staffWatch = await watch(staff);
      const coupleContext = await browser.newContext({
        baseURL: origin,
        storageState: await couple.storageState(),
        viewport: { width: 1280, height: 1100 },
      });
      const page = await coupleContext.newPage();
      const coupleWatch = await watch(page);

      // 配置パターンを送る前は、新郎新婦には「届くまでお待ちください」と出る
      await page.goto('/mypage/seating');
      await page.getByText('プランナーから卓の配置が届くまでお待ちください。').waitFor();

      // プランナーが案件詳細の「卓の配置パターン」で、2卓（各4名）の配置を作って送る
      await staff.goto(`/cases/${ids.caseA}#seating`);
      const layoutSection = staff.locator('#seating');
      await layoutSection.getByRole('button', { name: '配置を作る', exact: true }).click();
      await layoutSection.getByRole('radio', { name: '卓の数を指定して並べる' }).check();
      await layoutSection.getByLabel('列', { exact: true }).selectOption('2');
      await layoutSection.getByLabel('段', { exact: true }).selectOption('1');
      await layoutSection.getByLabel('1卓の定員').selectOption('4');
      await layoutSection.getByRole('checkbox', { name: /席次のルールで/ }).uncheck();
      await layoutSection.getByLabel('配置の名前').fill(layoutName);
      await layoutSection.getByRole('button', { name: 'この内容で作る', exact: true }).click();
      await layoutSection
        .getByRole('button', { name: 'この配置を新郎新婦に送る', exact: true })
        .click();
      await layoutSection.getByRole('button', { name: '送るのをやめる', exact: true }).waitFor();
      await layoutSection
        .getByRole('button', { name: new RegExp(`^${layoutName}\\s*送付済み`) })
        .waitFor();
      await shot(staff, 'staff-layout');

      // 新郎新婦に配置が届く（届いた配置が1つだけなので、そのまま選ばれた状態で開く）。
      // 卓を押して3名を割り当てる
      await page.reload();
      await page.getByText('席に着いた方 0 / 3名').waitFor();
      await page.getByText('席がまだの方（3名）').waitFor();
      // 保存して読み直し（保存した内容が残ることも確かめる）、確認を挟んで提出する
      const saveAndSubmit = async (shotName) => {
        const saved = page.waitForResponse(
          (r) => r.url().endsWith('/seating-chart') && r.request().method() === 'PUT',
        );
        await page.getByRole('button', { name: '保存する', exact: true }).click();
        assert.equal((await saved).status(), 200);
        await page.reload();
        await page.getByText('席に着いた方 3 / 3名').waitFor();
        await shot(page, shotName);
        await page.getByRole('button', { name: '提出する', exact: true }).click();
        await page.getByText('プランナーの確認が終わるまで、席次は変更できなくなります').waitFor();
        const submitted = page.waitForResponse((r) => r.url().endsWith('/seating-chart/submit'));
        await page.getByRole('button', { name: '提出する', exact: true }).click();
        assert.equal((await submitted).status(), 200);
        await page.getByText('提出しました。プランナーが確認しています。').waitFor();
      };
      const seatInto = async (tableName, guestName) => {
        await page.getByRole('button', { name: new RegExp(`^${tableName}、`) }).click();
        const select = page.getByLabel('この卓に入れる');
        const option = select.locator('option', { hasText: guestName });
        await select.selectOption(await option.getAttribute('value'));
      };
      await seatInto('1卓', bride);
      await seatInto('1卓', groom);
      await seatInto('2卓', colleague);
      await page.getByText('席に着いた方 3 / 3名').waitFor();
      await page.getByText('全員の席が決まっています。').waitFor();
      await saveAndSubmit('couple-seating');
      // 提出後は席を変えられない
      assert.equal(await page.getByRole('button', { name: '保存する', exact: true }).count(), 0);

      // プランナーに通知が届き、「席次の確認」に提出内容が出る。直してほしい点を書いて差し戻す
      const notices = JSON.stringify(await (await planner.get('/api/notifications')).json());
      assert.ok(notices.includes('席次が提出されました'));
      await staff.reload();
      const review = staff
        .locator('section')
        .filter({ has: staff.getByRole('heading', { name: '席次の確認', exact: true }) });
      await review.getByText('提出済み（確認待ち）').waitFor();
      await review.getByText(`1卓: ${bride}、${groom}`).waitFor();
      await review.getByText(`2卓: ${colleague}`).waitFor();
      await shot(staff, 'staff-review');
      await review
        .getByLabel(/新郎新婦への連絡/)
        .fill(`${groom}さんは${colleague}さんと同じ卓にしてください`);
      await review.getByRole('button', { name: '修正をお願いする', exact: true }).click();
      await review.getByText('修正のお願い済み').waitFor();
      await review
        .getByText(`修正のお願い: ${groom}さんは${colleague}さんと同じ卓にしてください`)
        .waitFor();

      // 新郎新婦は差し戻しの連絡を見て、席を移して保存し、もう一度提出する
      await page.reload();
      await page.getByText('プランナーからのご連絡').waitFor();
      await page.getByText(`${groom}さんは${colleague}さんと同じ卓にしてください`).waitFor();
      await page.getByRole('button', { name: /^1卓、/ }).click();
      await page.getByRole('button', { name: `${groom}さんを席から外す` }).click();
      await page.getByText('席に着いた方 2 / 3名').waitFor();
      await seatInto('2卓', groom);
      await page.getByText('席に着いた方 3 / 3名').waitFor();
      await saveAndSubmit('couple-seating-fixed');

      // プランナーが直った内容を見て承認すると、新郎新婦の画面で確定になる
      await staff.reload();
      await review.getByText('提出済み（確認待ち）').waitFor();
      await review.getByText(`1卓: ${bride}`, { exact: true }).waitFor();
      await review.getByText(`2卓: ${colleague}、${groom}`).waitFor();
      await review.getByRole('button', { name: '承認して確定', exact: true }).click();
      await review.getByText('確定済み').waitFor();
      assert.equal(
        await review.getByRole('button', { name: '承認して確定', exact: true }).count(),
        0,
      );
      await page.reload();
      await page.getByText('席次が確定しました。').waitFor();
      assert.equal(await page.getByRole('button', { name: '提出する', exact: true }).count(), 0);

      const coupleNotices = JSON.stringify(await (await couple.get('/api/notifications')).json());
      assert.ok(coupleNotices.includes('席次の修正のお願い'));
      assert.ok(coupleNotices.includes('席次が確定しました'));
      assert.deepEqual([...staffWatch.errors, ...coupleWatch.errors], []);
      assert.deepEqual([...staffWatch.external, ...coupleWatch.external], []);
    } finally {
      await browser.close();
    }
  },
);
