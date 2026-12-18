import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { ids, seedAppFixtures } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import {
  loadGuestBook,
  mergeGuestResponse,
  reissueGuestForm,
  reviewGuest,
  submitGuestResponse,
} from '../../src/lib/d1/guests.ts';
import {
  deleteSeatingLayout,
  hasOfferedSeatingLayout,
  loadSeatingChart,
  loadSeatingLayouts,
  reviewSeatingChart,
  saveSeatingChart,
  saveSeatingLayout,
  setSeatingLayoutOffered,
  submitSeatingChart,
} from '../../src/lib/d1/seating.ts';
import { listMessages } from '../../src/lib/d1/messages.ts';
import { countUnreadNotifications } from '../../src/lib/d1/notifications.ts';
import { hashInvitationToken } from '../../src/lib/services/invitations.ts';

let platform, db;
const actor = (id) => ({ id });
const plannerA = actor(ids.plannerA),
  plannerA2 = actor(ids.plannerA2),
  adminA = actor(ids.adminA),
  coupleA = actor(ids.coupleA),
  coupleB = actor(ids.coupleB);

const person = (fullName, extra = {}) => ({
  fullName,
  kana: 'ふりがな',
  ageCategory: 'adult',
  gender: 'female',
  allergyNote: '',
  assistanceNeeds: [],
  assistanceNote: '',
  ...extra,
});
const response = (
  guests,
  { attending = true, guestSide = 'bride', relationship = 'friend' } = {},
) => ({
  attending,
  guestSide,
  relationship,
  guests,
});

const table = (name, extra = {}) => ({
  name,
  capacity: 8,
  shape: 'round',
  x: 0.3,
  y: 0.5,
  allowedTags: [],
  ...extra,
});

let bride1, bride2, groom1, unchecked1, declined1;
let layoutId, tableBride, tableAny;

before(async () => {
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  db = platform.env.DB;
  for (const file of (await readdir('cloudflare/migrations')).sort()) {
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

  // ゲスト: 新婦側・友人2名（本人＋同伴）、新郎側・家族1名、出席だが未確認1名、欠席1名
  const token = await reissueGuestForm(db, coupleA, ids.caseA);
  const hash = hashInvitationToken(token);
  await submitGuestResponse(db, hash, response([person('新婦本人'), person('新婦同伴')]));
  await submitGuestResponse(
    db,
    hash,
    response([person('新郎家族')], { guestSide: 'groom', relationship: 'family' }),
  );
  await submitGuestResponse(db, hash, response([person('未確認の友人')]));
  await submitGuestResponse(db, hash, response([person('欠席者')], { attending: false }));

  const book = await loadGuestBook(db, coupleA, ids.caseA);
  const people = Object.fromEntries(
    book.responses.flatMap((r) => r.people.map((p) => [p.fullName, p])),
  );
  bride1 = people['新婦本人'];
  bride2 = people['新婦同伴'];
  groom1 = people['新郎家族'];
  unchecked1 = people['未確認の友人'];
  declined1 = people['欠席者'];
  for (const p of [bride1, bride2, groom1])
    await reviewGuest(db, coupleA, ids.caseA, p.id, { checked: true });
});

after(async () => platform?.dispose());

test('配置パターンは担当スタッフだけが作れ、卓のIDは保存し直しても変わらない（#180）', async () => {
  // 新郎新婦と、担当でないプランナー（案件自体が見えない）は作れない
  await assert.rejects(
    saveSeatingLayout(db, coupleA, ids.caseA, null, {
      name: '配置1',
      hallShape: 'wide',
      tables: [table('1卓')],
    }),
    (e) => e.code === 'FORBIDDEN',
  );
  await assert.rejects(
    saveSeatingLayout(db, plannerA2, ids.caseA, null, {
      name: '配置1',
      hallShape: 'wide',
      tables: [table('1卓')],
    }),
    (e) => e.code === 'NOT_FOUND',
  );
  // この案件にない自由タグを「座れる人」に使えない
  await assert.rejects(
    saveSeatingLayout(db, plannerA, ids.caseA, null, {
      name: '配置1',
      hallShape: 'wide',
      tables: [table('1卓', { allowedTags: ['tag:00000000-0000-4000-8000-000000000099'] })],
    }),
    (e) => e.code === 'UNPROCESSABLE',
  );

  layoutId = await saveSeatingLayout(db, plannerA, ids.caseA, null, {
    name: '円卓ちらし型',
    hallShape: 'wide',
    tables: [
      table('新婦友人卓', { x: 0.7, allowedTags: ['side:bride', 'relationship:friend'] }),
      table('自由卓', { x: 0.3, y: 0.7 }),
    ],
  });
  const layouts = await loadSeatingLayouts(db, plannerA, ids.caseA);
  assert.equal(layouts.length, 1);
  assert.equal(layouts[0].offeredAt, null);
  [tableBride, tableAny] = layouts[0].tables.map((t) => t.id);

  // 卓の ID を保ったまま名前だけ変える
  await saveSeatingLayout(db, plannerA, ids.caseA, layoutId, {
    name: '円卓ちらし型',
    hallShape: 'wide',
    tables: [
      {
        ...table('新婦友人1卓', { x: 0.7, allowedTags: ['side:bride', 'relationship:friend'] }),
        id: tableBride,
      },
      { ...table('自由卓', { x: 0.3, y: 0.7, scale: 1.4 }), id: tableAny },
    ],
  });
  const again = await loadSeatingLayouts(db, plannerA, ids.caseA);
  // 大きさを送らなかった卓は標準、送った卓はその倍率で保存される
  assert.deepEqual(
    again[0].tables.map((t) => t.scale),
    [1, 1.4],
  );
  assert.deepEqual(
    again[0].tables.map((t) => t.id),
    [tableBride, tableAny],
  );
  assert.equal(again[0].tables[0].name, '新婦友人1卓');
});

test('送った配置だけが新郎新婦に見え、削除もできる（#180）', async () => {
  assert.equal((await loadSeatingLayouts(db, coupleA, ids.caseA)).length, 0);
  assert.equal(await hasOfferedSeatingLayout(db, coupleA, ids.caseA), false);
  await setSeatingLayoutOffered(db, adminA, layoutId, true);
  assert.equal(await hasOfferedSeatingLayout(db, coupleA, ids.caseA), true);
  const offered = await loadSeatingLayouts(db, coupleA, ids.caseA);
  assert.equal(offered.length, 1);
  assert.ok(offered[0].offeredAt);

  const extra = await saveSeatingLayout(db, plannerA, ids.caseA, null, {
    name: '消す配置',
    hallShape: 'tall',
    tables: [table('1卓')],
  });
  await deleteSeatingLayout(db, plannerA, extra);
  assert.equal((await loadSeatingLayouts(db, plannerA, ids.caseA)).length, 1);
});

test('席次は新郎新婦だけが保存でき、版・適格・条件・定員をDB側でも確かめる（#181）', async () => {
  const save = (assignments, version = 0, layout = layoutId) =>
    saveSeatingChart(db, coupleA, ids.caseA, { layoutId: layout, version, assignments });
  const pair = (guestId, tableId) => ({ guestId, tableId });

  // プランナーは席次を保存できない
  await assert.rejects(
    saveSeatingChart(db, plannerA, ids.caseA, { layoutId, version: 0, assignments: [] }),
    (e) => e.code === 'FORBIDDEN',
  );
  // 別の案件の新郎新婦はこの案件が見えない
  await assert.rejects(
    saveSeatingChart(db, coupleB, ids.caseA, { layoutId, version: 0, assignments: [] }),
    (e) => e.code === 'NOT_FOUND' || e.code === 'FORBIDDEN',
  );
  // 版が合わない
  await assert.rejects(save([], 5), (e) => e.code === 'CONFLICT');
  // 未確認の出席者と欠席者は入れられない
  await assert.rejects(save([pair(unchecked1.id, tableAny)]), (e) => e.code === 'UNPROCESSABLE');
  await assert.rejects(save([pair(declined1.id, tableAny)]), (e) => e.code === 'UNPROCESSABLE');
  // 新郎家族は新婦友人卓に入れない（卓の条件）
  await assert.rejects(save([pair(groom1.id, tableBride)]), (e) => e.code === 'UNPROCESSABLE');
  // 同じ人を2席に入れられない
  await assert.rejects(
    save([pair(bride1.id, tableAny), pair(bride1.id, tableBride)]),
    (e) => e.code === 'UNPROCESSABLE',
  );

  // 定員: 定員2の小さい配置では3人入らない
  const small = await saveSeatingLayout(db, plannerA, ids.caseA, null, {
    name: '小さい配置',
    hallShape: 'tall',
    tables: [table('小卓', { capacity: 2 })],
  });
  await setSeatingLayoutOffered(db, plannerA, small, true);
  const smallTable = (await loadSeatingLayouts(db, plannerA, ids.caseA)).find((l) => l.id === small)
    .tables[0].id;
  await assert.rejects(
    save(
      [pair(bride1.id, smallTable), pair(bride2.id, smallTable), pair(groom1.id, smallTable)],
      0,
      small,
    ),
    (e) => e.code === 'UNPROCESSABLE',
  );
  await deleteSeatingLayout(db, plannerA, small);

  // 正常な保存。版が 0 → 1 になる
  const v1 = await save([pair(bride1.id, tableBride), pair(bride2.id, tableBride)]);
  assert.equal(v1, 1);
  const chart = await loadSeatingChart(db, coupleA, ids.caseA);
  assert.equal(chart.version, 1);
  assert.equal(chart.status, 'draft');
  assert.deepEqual(chart.seating[tableBride], [bride1.id, bride2.id]);
  // 古い版での再保存は競合
  await assert.rejects(save([pair(bride1.id, tableBride)], 0), (e) => e.code === 'CONFLICT');
});

test('まとめた回答の席は消さずに表示・提出の対象から外し、元に戻すと元の席に戻る（#726）', async () => {
  const seated = async () => (await loadSeatingChart(db, coupleA, ids.caseA)).seating;
  assert.deepEqual((await seated())[tableBride], [bride1.id, bride2.id]);
  const book = await loadGuestBook(db, coupleA, ids.caseA);
  const responseId = book.responses.find((r) => r.people.some((p) => p.id === bride1.id)).id;

  await mergeGuestResponse(db, coupleA, ids.caseA, responseId, true);
  assert.equal((await seated())[tableBride], undefined);
  // 行は残っている
  const kept = await db
    .prepare('SELECT count(*) AS n FROM seating_assignments WHERE case_id=?')
    .bind(ids.caseA)
    .first();
  assert.equal(kept.n, 2);

  await mergeGuestResponse(db, coupleA, ids.caseA, responseId, false);
  assert.deepEqual((await seated())[tableBride], [bride1.id, bride2.id]);
});

test('提出は全員の席が決まってから。提出後は変更できず、プランナーへ通知が届く（#181）', async () => {
  // groom1 が未配置のままでは提出できない（現在の版は 1）
  await assert.rejects(
    submitSeatingChart(db, coupleA, ids.caseA, 1),
    (e) => e.code === 'UNPROCESSABLE',
  );
  const v2 = await saveSeatingChart(db, coupleA, ids.caseA, {
    layoutId,
    version: 1,
    assignments: [
      { guestId: bride1.id, tableId: tableBride },
      { guestId: bride2.id, tableId: tableBride },
      { guestId: groom1.id, tableId: tableAny },
    ],
  });
  assert.equal(v2, 2);
  const unreadBefore = await countUnreadNotifications(db, plannerA);
  const v3 = await submitSeatingChart(db, coupleA, ids.caseA, 2);
  assert.equal(v3, 3);
  // 担当プランナーのベルに未読が1つ増える（#870）
  assert.equal(await countUnreadNotifications(db, plannerA), unreadBefore + 1);
  const chart = await loadSeatingChart(db, plannerA, ids.caseA);
  assert.equal(chart.status, 'submitted');
  assert.ok(chart.submittedAt);
  // 提出後は保存できない
  await assert.rejects(
    saveSeatingChart(db, coupleA, ids.caseA, { layoutId, version: 3, assignments: [] }),
    (e) => e.code === 'UNPROCESSABLE',
  );
  const notices = await db
    .prepare(
      `SELECT * FROM notifications WHERE recipient_user_id=? AND title='席次が提出されました'`,
    )
    .bind(ids.plannerA)
    .all();
  assert.equal(notices.results.length, 1);
  assert.equal(notices.results[0].link_path, `/cases/${ids.caseA}`);
});

test('承認で確定し、差し戻すと再び編集でき、どちらも新郎新婦へ通知が届く（#182）', async () => {
  // 新郎新婦は確認できない
  await assert.rejects(
    reviewSeatingChart(db, coupleA, ids.caseA, { decision: 'approved', version: 3 }),
    (e) => e.code === 'FORBIDDEN',
  );
  const returned = await reviewSeatingChart(db, plannerA, ids.caseA, {
    decision: 'returned',
    feedback: '主賓の席を高砂に近い卓へ移してください',
    version: 3,
  });
  assert.equal(returned.status, 'returned');
  // 差し戻されると、同じ版での確認は競合になる
  await assert.rejects(
    reviewSeatingChart(db, plannerA, ids.caseA, { decision: 'approved', version: 3 }),
    (e) => e.code === 'UNPROCESSABLE',
  );
  let chart = await loadSeatingChart(db, coupleA, ids.caseA);
  assert.equal(chart.feedback, '主賓の席を高砂に近い卓へ移してください');
  const fixNotices = await db
    .prepare(
      `SELECT * FROM notifications WHERE recipient_user_id=? AND notification_type='needs_fix'`,
    )
    .bind(ids.coupleA)
    .all();
  assert.equal(fixNotices.results.length, 1);
  assert.equal(fixNotices.results[0].link_path, '/mypage/seating');

  // 差し戻されたら再び保存・提出できる
  const v = await saveSeatingChart(db, coupleA, ids.caseA, {
    layoutId,
    version: chart.version,
    assignments: [
      { guestId: bride1.id, tableId: tableBride },
      { guestId: bride2.id, tableId: tableBride },
      { guestId: groom1.id, tableId: tableAny },
    ],
  });
  const submittedVersion = await submitSeatingChart(db, coupleA, ids.caseA, v);

  // 提出済みの席次が使っている配置は、撤回・削除・変更できない（409）
  const used = (await loadSeatingLayouts(db, plannerA, ids.caseA)).find((l) => l.id === layoutId);
  assert.equal(used.usage.status, 'submitted');
  assert.equal(used.usage.placed, 3);
  await assert.rejects(
    setSeatingLayoutOffered(db, plannerA, layoutId, false),
    (e) => e.code === 'CONFLICT',
  );
  await assert.rejects(deleteSeatingLayout(db, plannerA, layoutId), (e) => e.code === 'CONFLICT');
  await assert.rejects(
    saveSeatingLayout(db, plannerA, ids.caseA, layoutId, {
      name: used.name,
      hallShape: used.hallShape,
      tables: used.tables.slice(1),
    }),
    (e) => e.code === 'CONFLICT',
  );

  // 古い版を見たまま確認すると 409
  await assert.rejects(
    reviewSeatingChart(db, plannerA, ids.caseA, {
      decision: 'approved',
      version: submittedVersion - 1,
    }),
    (e) => e.code === 'CONFLICT',
  );
  const approved = await reviewSeatingChart(db, plannerA, ids.caseA, {
    decision: 'approved',
    version: submittedVersion,
  });
  assert.equal(approved.status, 'approved');
  chart = await loadSeatingChart(db, coupleA, ids.caseA);
  assert.equal(chart.status, 'approved');
  // 確定後は保存できない
  await assert.rejects(
    saveSeatingChart(db, coupleA, ids.caseA, {
      layoutId,
      version: chart.version,
      assignments: [],
    }),
    (e) => e.code === 'UNPROCESSABLE',
  );
  const okNotices = await db
    .prepare(`SELECT * FROM notifications WHERE recipient_user_id=? AND title='席次が確定しました'`)
    .bind(ids.coupleA)
    .all();
  assert.equal(okNotices.results.length, 1);
});

test('席次の提出・差し戻し・確定がシステムメッセージとしてチャットに流れる', async () => {
  const { items } = await listMessages(db, plannerA, ids.caseA, { limit: 50 });
  const system = items.filter((m) => m.kind === 'system');
  assert.deepEqual(
    system.map((m) => m.eventType),
    ['seating_submitted', 'seating_returned', 'seating_submitted', 'seating_approved'],
  );
  assert.ok(system.every((m) => m.refs[0].type === 'seating' && m.refs[0].title === '席次表'));
  assert.equal(system[1].body, 'plannerAさんが席次の修正をお願いしました');
  assert.equal(system[3].body, 'plannerAさんが席次を確定しました');
});

test('提出・確定後に座っている方の回答を変えると、席次を差し戻しにして知らせる（#742）', async () => {
  const chart = () => loadSeatingChart(db, coupleA, ids.caseA);
  const count = async (recipient, title) =>
    (
      await db
        .prepare('SELECT count(*) AS n FROM notifications WHERE recipient_user_id=? AND title=?')
        .bind(recipient, title)
        .first()
    ).n;
  const book = await loadGuestBook(db, coupleA, ids.caseA);
  const responseOf = (guest) =>
    book.responses.find((r) => r.people.some((p) => p.id === guest.id)).id;
  assert.equal((await chart()).status, 'approved');
  const coupleFixes = await count(ids.coupleA, '席次の修正のお願い');

  // 確定済みの席次に座っている方の回答をまとめる → 差し戻し。担当プランナーへ知らせる
  const before = (await chart()).version;
  await mergeGuestResponse(db, coupleA, ids.caseA, responseOf(bride1), true);
  let now = await chart();
  assert.equal(now.status, 'returned');
  assert.equal(now.version, before + 1);
  assert.ok(now.feedback);
  assert.equal(await count(ids.plannerA, '席次が提出前に戻りました'), 1);
  // 操作した本人には届けない
  assert.equal(await count(ids.coupleA, '席次の修正のお願い'), coupleFixes);

  // 差し戻し中に戻しても、席次の状態と通知は変わらない
  await mergeGuestResponse(db, coupleA, ids.caseA, responseOf(bride1), false);
  assert.equal((await chart()).status, 'returned');
  assert.equal(await count(ids.plannerA, '席次が提出前に戻りました'), 1);

  // 提出し直したあと、プランナーが座っている方の確認済みを外す → 差し戻し。新郎新婦へ知らせる
  const v = await saveSeatingChart(db, coupleA, ids.caseA, {
    layoutId,
    version: (await chart()).version,
    assignments: [
      { guestId: bride1.id, tableId: tableBride },
      { guestId: bride2.id, tableId: tableBride },
      { guestId: groom1.id, tableId: tableAny },
    ],
  });
  await submitSeatingChart(db, coupleA, ids.caseA, v);
  // まとめていない回答を「戻す」再送では、提出済みの席次は変わらない
  await mergeGuestResponse(db, coupleA, ids.caseA, responseOf(bride1), false);
  assert.equal((await chart()).status, 'submitted');
  await reviewGuest(db, plannerA, ids.caseA, groom1.id, { checked: false });
  assert.equal((await chart()).status, 'returned');
  assert.equal(await count(ids.coupleA, '席次の修正のお願い'), coupleFixes + 1);
  assert.equal(await count(ids.plannerA, '席次が提出前に戻りました'), 1);

  // 席次に座っていない方の回答をまとめても、提出済みの席次はそのまま
  const v2 = await saveSeatingChart(db, coupleA, ids.caseA, {
    layoutId,
    version: (await chart()).version,
    assignments: [
      { guestId: bride1.id, tableId: tableBride },
      { guestId: bride2.id, tableId: tableBride },
    ],
  });
  await submitSeatingChart(db, coupleA, ids.caseA, v2);
  await mergeGuestResponse(db, coupleA, ids.caseA, responseOf(unchecked1), true);
  now = await chart();
  assert.equal(now.status, 'submitted');
  assert.deepEqual(now.seating[tableBride], [bride1.id, bride2.id]);
});

test('アーカイブ済みの案件は配置も席次も変更できない', async () => {
  await db
    .prepare('UPDATE wedding_cases SET archived_at=? WHERE id=?')
    .bind(new Date().toISOString(), ids.caseA)
    .run();
  // プランナーと新郎新婦からはアーカイブ済み案件自体が見えなくなる（既存scopeの作法）
  await assert.rejects(
    saveSeatingLayout(db, plannerA, ids.caseA, null, {
      name: '配置2',
      hallShape: 'wide',
      tables: [table('1卓')],
    }),
    (e) => e.code === 'NOT_FOUND',
  );
  await assert.rejects(
    saveSeatingChart(db, coupleA, ids.caseA, { layoutId, version: 99, assignments: [] }),
    (e) => e.code === 'NOT_FOUND',
  );
  // 管理者は見えるが、変更はアーカイブ済みとして止める
  await assert.rejects(
    saveSeatingLayout(db, adminA, ids.caseA, null, {
      name: '配置2',
      hallShape: 'wide',
      tables: [table('1卓')],
    }),
    (e) => e.code === 'UNPROCESSABLE',
  );
});
