import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, request } from '@playwright/test';

const origin = 'http://127.0.0.1:3104';
const { users } = JSON.parse(await readFile('.wrangler/app-local/credentials.json', 'utf8'));

test(
  'Issue #368: 新郎新婦の下部ナビは5項目で、「その他」メニューをマウスとキーボードで開閉・移動できる',
  { timeout: 120_000 },
  async () => {
    const api = await request.newContext({
      baseURL: origin,
      extraHTTPHeaders: { Origin: origin },
      timeout: 120_000,
    });
    const login = await api.post('/api/auth/password-login', { data: users.coupleA });
    assert.equal(login.status(), 200, 'login coupleA');
    const browser = await chromium.launch({
      headless: true,
      ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
        ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
        : {}),
    });

    try {
      const context = await browser.newContext({
        storageState: await api.storageState(),
        viewport: { width: 360, height: 740 },
      });
      const page = await context.newPage();
      page.setDefaultTimeout(120_000);
      const nav = page.getByRole('navigation', { name: '主要メニュー' });
      const more = nav.getByRole('button', { name: /^その他/ });
      const caseLink = nav.getByRole('link', { name: '挙式情報' });
      const guestsLink = nav.getByRole('link', { name: 'ゲストの出欠' });
      const seatingLink = nav.getByRole('link', { name: '席次' });
      const accountLink = nav.getByRole('link', { name: 'アカウント' });
      const expanded = () => more.getAttribute('aria-expanded');
      const focused = () => page.evaluate(() => document.activeElement?.textContent?.trim());
      const pathIs = (path) => page.waitForURL((url) => url.pathname === path);

      await page.goto(`${origin}/mypage`);
      // 開発サーバーの左下のバッジが 360px 幅で「ホーム」に重なり、クリックを横取りするので隠す。
      await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });

      // 常設は4つのリンク＋「その他」の5項目。その他の中身は閉じているあいだ見えない。
      assert.deepEqual(await nav.locator(':scope > ul > li > a').allTextContents(), [
        'ホーム',
        'やること',
        '準備の流れ',
        'チャット',
      ]);
      assert.equal(await more.textContent(), 'その他');
      assert.equal(await expanded(), 'false');
      assert.equal(await caseLink.isVisible(), false);

      // クリックで開閉し、フォーカスはボタンに残る。
      await more.click();
      assert.equal(await expanded(), 'true');
      assert.equal(await caseLink.isVisible(), true);
      assert.equal(await focused(), 'その他');
      await more.click();
      assert.equal(await expanded(), 'false');

      // 外側を押すと閉じる。
      await more.click();
      await page.mouse.click(20, 200);
      assert.equal(await expanded(), 'false');

      // Space・Enter でも開閉し、フォーカスはボタンに残る（もう一度押せば閉じる）。
      await more.focus();
      await page.keyboard.press('Space');
      assert.equal(await expanded(), 'true');
      assert.equal(await focused(), 'その他');
      await page.keyboard.press('Space');
      assert.equal(await expanded(), 'false');
      await page.keyboard.press('Enter');
      assert.equal(await expanded(), 'true');
      await page.keyboard.press('Enter');
      assert.equal(await expanded(), 'false');

      // ↓ で開いて先頭へ、↑↓は循環、Home／End、Esc で閉じてボタンへ戻る。
      await page.keyboard.press('ArrowDown');
      assert.equal(await expanded(), 'true');
      assert.equal(await focused(), '挙式情報');
      await page.keyboard.press('ArrowDown');
      assert.equal(await focused(), 'ゲストの出欠');
      await page.keyboard.press('ArrowDown');
      assert.equal(await focused(), '席次');
      await page.keyboard.press('ArrowDown');
      assert.equal(await focused(), '演出');
      await page.keyboard.press('ArrowDown');
      assert.equal(await focused(), '会場');
      await page.keyboard.press('ArrowDown');
      assert.equal(await focused(), 'よくある質問');
      await page.keyboard.press('ArrowDown');
      assert.equal(await focused(), 'AIに質問');
      await page.keyboard.press('ArrowDown');
      assert.equal(await focused(), 'アカウント');
      await page.keyboard.press('ArrowDown');
      assert.equal(await focused(), '挙式情報');
      await page.keyboard.press('ArrowUp');
      assert.equal(await focused(), 'アカウント');
      await page.keyboard.press('Home');
      assert.equal(await focused(), '挙式情報');
      await page.keyboard.press('End');
      assert.equal(await focused(), 'アカウント');
      await page.keyboard.press('Escape');
      assert.equal(await expanded(), 'false');
      assert.equal(await focused(), 'その他');

      // ↑ で開くと末尾へ。開いたまま Tab でメニューの外へ出ると閉じる。
      await page.keyboard.press('ArrowUp');
      assert.equal(await focused(), 'アカウント');
      await page.keyboard.press('Tab');
      assert.equal(await expanded(), 'false');

      // メニューから移った先では「その他」が現在地になり、項目名も読み上げる。
      await more.click();
      await caseLink.click();
      await pathIs('/mypage/case');
      assert.equal(await expanded(), 'false');
      assert.equal(await more.getAttribute('aria-current'), null);
      assert.match((await more.textContent()) ?? '', /表示中: 挙式情報/);
      assert.equal(
        await nav
          .getByRole('link', { name: '挙式情報', includeHidden: true })
          .getAttribute('aria-current'),
        'page',
      );

      // 表示中の画面のリンクを押すと、閉じてボタンへフォーカスを戻す（body に落とさない）。
      await more.click();
      await caseLink.click();
      assert.equal(await expanded(), 'false');
      assert.equal(await focused(), (await more.textContent())?.trim());

      // 開いたまま戻る・進むで元の画面へ戻っても、メニューは開き直さない。
      await more.click();
      assert.equal(await expanded(), 'true');
      await page.goBack();
      await pathIs('/mypage');
      assert.equal(await expanded(), 'false');
      await page.goForward();
      await pathIs('/mypage/case');
      await page.waitForTimeout(300);
      assert.equal(await expanded(), 'false');
      assert.equal(await caseLink.isVisible(), false);

      // すべての移動先へナビから届き、「その他」配下の現在地も示す。
      for (const [label, path] of [
        ['ホーム', '/mypage'],
        ['やること', '/mypage/tasks'],
        ['準備の流れ', '/mypage/timeline'],
        ['チャット', '/mypage/chat'],
      ]) {
        await nav.getByRole('link', { name: label, exact: true }).click();
        await pathIs(path);
      }
      for (const [link, label, path] of [
        [guestsLink, 'ゲストの出欠', '/mypage/guests'],
        [seatingLink, '席次', '/mypage/seating'],
        [nav.getByRole('link', { name: '演出' }), '演出', '/mypage/stage'],
        [nav.getByRole('link', { name: '会場' }), '会場', '/mypage/venue'],
        [nav.getByRole('link', { name: 'よくある質問' }), 'よくある質問', '/mypage/faq'],
        [nav.getByRole('link', { name: 'AIに質問' }), 'AIに質問', '/mypage/ai'],
        [accountLink, 'アカウント', '/mypage/account'],
        [caseLink, '挙式情報', '/mypage/case'],
      ]) {
        await more.click();
        await link.click();
        await pathIs(path);
        assert.match((await more.textContent()) ?? '', new RegExp(`表示中: ${label}`));
      }
    } finally {
      await browser.close();
      await api.dispose();
    }
  },
);
