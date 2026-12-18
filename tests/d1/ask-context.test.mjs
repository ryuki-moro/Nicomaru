import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { ids, seedAppFixtures } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import { ASK_SECTIONS, ASK_SECTION_LINKS, loadAskContext } from '../../src/lib/d1/ask-context.ts';

// Issue #893: 新郎新婦のAI質問に渡す、案件のアプリ上のデータ
let platform, db;
const user = (name, role, venueId) => ({ id: ids[name], role, venueId });
const coupleA = user('coupleA', 'couple', ids.venueA);
const emptyCouple = { id: 'user-empty-couple', role: 'couple', venueId: ids.venueB };
const TODAY = '2026-12-18';
const emptyCaseId = 'case-empty';

before(async () => {
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  db = platform.env.DB;
  for (const file of (await readdir('cloudflare/migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    const sql = await readFile(`cloudflare/migrations/${file}`, 'utf8');
    await db.batch(
      sql
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => db.prepare(s)),
    );
  }
  await seedAppFixtures(db, encryptPii);

  const guest = (caseId, id, name, status, extra = {}) =>
    db
      .prepare(
        `INSERT INTO case_guests (id,case_id,full_name,kana,allergy_note,invitation_status,response_group_id,is_companion,assistance_needs,postal_code,address,checked_at,responded_at,created_at)
         VALUES (?,?,?,?,?,?,?,0,'[]',?,?,?,'2026-12-01T00:00:00.000Z','2026-12-01T00:00:00.000Z')`,
      )
      .bind(
        id,
        caseId,
        encryptPii(name),
        encryptPii('ふりがな'),
        extra.allergy ? encryptPii(extra.allergy) : null,
        status,
        id,
        extra.address ? encryptPii('1234567') : null,
        extra.address ? encryptPii(extra.address) : null,
        extra.checked ? '2026-12-02T00:00:00.000Z' : null,
      );
  const task = (id, caseId, title, due, status) =>
    db
      .prepare(
        'INSERT INTO case_tasks(id,case_id,title,due_date,status,display_order) VALUES (?,?,?,?,?,0)',
      )
      .bind(id, caseId, title, due, status);
  await db.batch([
    guest(ids.caseA, 'ga1', '山田一郎', 'reply_yes', {
      allergy: 'そばアレルギー重症',
      address: '東京都千代田区秘密町9-9',
      checked: true,
    }),
    guest(ids.caseA, 'ga2', '佐藤二郎', 'reply_no'),
    guest(ids.caseB, 'gb1', '他案件のゲスト太郎', 'reply_yes', { checked: true }),
    task('ta-late', ids.caseA, '期限切れの書類', '2026-12-01', 'not_started'),
    task('ta-fix', ids.caseA, '差し戻しのBGM', '2027-01-10', 'needs_fix'),
    task('ta-done', ids.caseA, '完了済みの作業', '2026-11-01', 'confirmed'),
    task('tb-1', ids.caseB, '他案件のやること', '2026-12-05', 'not_started'),
    db
      .prepare(
        "INSERT INTO wedding_cases(id,venue_id,primary_planner_id,plan_type_id,case_code,wedding_date) VALUES (?,?,?,?,'E-001','2027-03-01')",
      )
      .bind(emptyCaseId, ids.venueB, ids.plannerB, ids.planB),
    db
      .prepare(
        'INSERT INTO "user" (id,name,email,emailVerified,createdAt,updatedAt) VALUES (?,?,?,1,0,0)',
      )
      .bind(emptyCouple.id, 'emptyCouple', 'empty-couple@example.test'),
    db
      .prepare("INSERT INTO user_profiles(id,venue_id,role,status) VALUES (?,?,'couple','active')")
      .bind(emptyCouple.id, ids.venueB),
    db
      .prepare("INSERT INTO couple_profiles VALUES (?,'bride',?,?,NULL,1)")
      .bind(emptyCaseId, emptyCouple.id, encryptPii('空 花子')),
  ]);
});
after(async () => platform?.dispose());

test('8つの節の見出しをすべて含み、節ごとの導線を持つ', async () => {
  const text = await loadAskContext(db, coupleA, ids.caseA, TODAY);
  for (const section of ASK_SECTIONS) {
    assert.ok(text.includes(`[app:${section}]`), section);
    assert.match(ASK_SECTION_LINKS[section].href, /^\/mypage\//);
  }
  assert.equal(ASK_SECTION_LINKS.case.href, '/mypage/case');
  assert.equal(ASK_SECTION_LINKS.guests.title, 'ゲストの出欠');
});

test('挙式情報に挙式日・あと何日・担当プランナーが入る', async () => {
  const text = await loadAskContext(db, coupleA, ids.caseA, TODAY);
  const line = text.split('\n').find((l) => l.startsWith('[app:case]'));
  assert.match(line, /2027-06-20/);
  assert.match(line, /あと184日/);
  assert.match(line, /plannerA/i);
});

test('やることは未完了を期限順に、期限切れの件数と差し戻しの件名つきで入る', async () => {
  const text = await loadAskContext(db, coupleA, ids.caseA, TODAY);
  const line = text.split('\n').find((l) => l.startsWith('[app:tasks]'));
  assert.match(line, /期限切れの書類（2026-12-01）/);
  assert.match(line, /期限切れ1件/);
  assert.match(line, /差し戻し.*差し戻しのBGM/);
  assert.ok(line.indexOf('期限切れの書類') < line.indexOf('出席者の確認'), '期限順');
  assert.doesNotMatch(line, /完了済みの作業/);
});

test('ゲストは人数だけで、住所・アレルギーの値を含まない', async () => {
  const text = await loadAskContext(db, coupleA, ids.caseA, TODAY);
  const line = text.split('\n').find((l) => l.startsWith('[app:guests]'));
  assert.match(line, /出席1人/);
  assert.match(line, /欠席1人/);
  assert.match(line, /未回答48人/);
  assert.doesNotMatch(text, /秘密町|1234567|そば/);
});

test('席次は状態と、席が決まっていないゲストの名前を入れる', async () => {
  const text = await loadAskContext(db, coupleA, ids.caseA, TODAY);
  const line = text.split('\n').find((l) => l.startsWith('[app:seating]'));
  assert.match(line, /作成中/);
  assert.match(line, /山田一郎/);
});

test('他案件のデータを含まない', async () => {
  const text = await loadAskContext(db, coupleA, ids.caseA, TODAY);
  // 他案件の出席済みゲスト・やること（誤った案件を読めば席次・やることの節に出る）
  assert.doesNotMatch(text, /他案件のゲスト太郎|他案件のやること/);
  // 自案件の値は入っている
  assert.match(text, /山田一郎/);
  assert.match(text, /期限切れの書類/);
});

test('空の案件は例外にならず、ゲスト・席次・演出が「まだありません」になる', async () => {
  const text = await loadAskContext(db, emptyCouple, emptyCaseId, TODAY);
  for (const section of ['guests', 'seating', 'stage']) {
    const line = text.split('\n').find((l) => l.startsWith(`[app:${section}]`));
    assert.match(line, /まだありません/, section);
  }
});

test('別の新郎新婦の案件は not found で失敗する', async () => {
  await assert.rejects(
    loadAskContext(db, coupleA, ids.caseB, TODAY),
    (error) => error.status === 404 || /見つかりません/.test(error.message),
  );
});
