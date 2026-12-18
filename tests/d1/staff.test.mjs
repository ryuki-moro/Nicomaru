import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { seedAppFixtures, ids } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import {
  createStaff,
  updateStaff,
  expiredInviteIds,
  hasPasswordSet,
  deleteStaff,
  handoverOptions,
  listStaff,
  managedStaff,
  passwordResettable,
  completePasswordSetup,
} from '../../src/lib/d1/staff.ts';
import { createD1Auth, resolveProfileState } from '../../src/lib/d1/auth.ts';
import { readMailbox } from '../../src/lib/d1/mailbox.ts';
import { updateVenueD1, venueSuspendImpactD1 } from '../../src/lib/d1/admin.ts';

let platform, db, auth, seeded;
const actor = (id, role, venueId) => ({
  id,
  role,
  venueId,
  authUserId: id,
  displayName: '検証',
  email: 'staff@example.test',
});
const system = actor(ids.system, 'system_admin', null);
const adminA = actor(ids.adminA, 'admin', ids.venueA);
const status = (error, code) => error?.code === code;
const tokenFor = async (email) => {
  const mail = (await readMailbox(db)).find((m) => m.email === email && m.kind === 'password');
  return new URL(mail.url).hash.replace('#token=', '');
};
const signIn = (email, password) =>
  auth.handler(
    new Request('http://127.0.0.1:3104/api/auth/sign-in/email', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://127.0.0.1:3104',
        'x-nicomaru-local-ip': randomUUID(),
      },
      body: JSON.stringify({ email, password }),
    }),
  );
const newPlanner = async () => {
  const email = `${randomUUID()}@example.test`;
  const created = await createStaff(db, adminA, {
    displayName: '新人 一郎',
    email,
    phone: '090-1234-5678',
  });
  return { ...created, email };
};

before(async () => {
  process.env.NICOMARU_DB = 'd1-local';
  process.env.APP_BASE_URL = 'http://127.0.0.1:3104';
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString('hex');
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  process.env.PII_HMAC_KEY = randomBytes(32).toString('base64');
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
  seeded = await seedAppFixtures(db, encryptPii);
  auth = createD1Auth(db);
});
after(async () => {
  await platform?.dispose();
});

test('admin は自式場の planner だけを作り、初回設定リンクでログインできるようになる', async () => {
  const { user, email } = await newPlanner();
  assert.equal(user.role, 'planner');
  assert.equal(user.status, 'invited');
  const row = await managedStaff(db, adminA, user.id);
  assert.equal(row.venue_id, ids.venueA);
  assert.equal(row.phone, '090-1234-5678');
  const stored = await db
    .prepare('SELECT phone FROM user_profiles WHERE id=?')
    .bind(user.id)
    .first();
  assert.notEqual(stored.phone, '090-1234-5678', '電話番号は暗号化して保存する');

  const token = await tokenFor(email);
  await assert.rejects(completePasswordSetup(db, 'invalid-token', 'x'.repeat(12)), (e) =>
    status(e, 'UNPROCESSABLE'),
  );
  // 直後のログイン画面に入れておくため、設定したアカウントのメールアドレスを返す（#783）
  assert.deepEqual(await completePasswordSetup(db, token, 'correct-horse-battery'), { email });
  const profile = await db
    .prepare('SELECT status FROM user_profiles WHERE id=?')
    .bind(user.id)
    .first();
  assert.equal(profile.status, 'active');
  assert.equal((await signIn(email, 'correct-horse-battery')).status, 200);
  // 同じリンクは2度使えない。
  await assert.rejects(completePasswordSetup(db, token, 'another-password-1'), (e) =>
    status(e, 'UNPROCESSABLE'),
  );
});

test('system_admin は指定式場に admin を作る。式場未指定・重複メールは拒否する', async () => {
  const email = `${randomUUID()}@example.test`;
  await assert.rejects(createStaff(db, system, { displayName: '管理 次郎', email }), (e) =>
    status(e, 'UNPROCESSABLE'),
  );
  const created = await createStaff(db, system, {
    displayName: '管理 次郎',
    email,
    venueId: ids.venueB,
  });
  assert.equal(created.user.role, 'admin');
  await assert.rejects(
    createStaff(db, adminA, { displayName: '重複', email: email.toUpperCase() }),
    (e) => status(e, 'CONFLICT'),
  );
});

test('一覧と管理範囲は式場で分かれ、新郎新婦は含まない', async () => {
  const { rows } = await listStaff(db, adminA, {});
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => r.venue_id === ids.venueA && r.role !== 'couple'));
  const all = await listStaff(db, system, { keyword: 'planner' });
  assert.ok(all.rows.some((r) => r.venue_id === ids.venueB));
  assert.equal(
    (await listStaff(db, adminA, { keyword: '%' })).rows.length,
    0,
    '% は文字として扱う',
  );
  await assert.rejects(managedStaff(db, adminA, ids.plannerB), (e) => status(e, 'NOT_FOUND'));
  await assert.rejects(managedStaff(db, adminA, ids.adminA), (e) => status(e, 'NOT_FOUND'));
  await assert.rejects(managedStaff(db, adminA, ids.coupleA), (e) => status(e, 'NOT_FOUND'));
  await assert.rejects(updateStaff(db, adminA, ids.plannerB, { displayName: '乗っ取り' }), (e) =>
    status(e, 'NOT_FOUND'),
  );
});

test('一覧の manageable は、変更画面を開けるかどうかと一致する（#751）', async () => {
  for (const who of [adminA, system]) {
    const { rows } = await listStaff(db, who, {});
    for (const row of rows) {
      const opens = await managedStaff(db, who, row.id).then(
        () => true,
        () => false,
      );
      assert.equal(row.manageable, opens, `${who.role} → ${row.role}`);
    }
  }
  const { rows } = await listStaff(db, adminA, {});
  assert.equal(rows.find((r) => r.id === ids.adminA).manageable, false);
  assert.ok(rows.some((r) => r.role === 'planner' && r.manageable));
});

test('停止すると発行済みセッションが消え、ログインできない。再送は招待中だけ', async () => {
  await assert.rejects(updateStaff(db, adminA, ids.plannerA2, { resendInviteLink: true }), (e) =>
    status(e, 'UNPROCESSABLE'),
  );
  await db
    .prepare(
      "INSERT INTO session(id,expiresAt,token,createdAt,updatedAt,userId) VALUES ('s-a2',?,?,?,?,?)",
    )
    .bind(Date.now() + 3600e3, randomUUID(), Date.now(), Date.now(), ids.plannerA2)
    .run();
  const result = await updateStaff(db, adminA, ids.plannerA2, { status: 'suspended' });
  assert.equal(result.status, 'suspended');
  const left = await db
    .prepare('SELECT count(*) n FROM session WHERE userId=?')
    .bind(ids.plannerA2)
    .first();
  assert.equal(left.n, 0);
  const { email, password } = seeded.users.plannerA2;
  assert.notEqual((await signIn(email, password)).status, 200);
  await updateStaff(db, adminA, ids.plannerA2, { status: 'active' });
  assert.equal((await signIn(email, password)).status, 200);
  const { user, email: invitedEmail } = await newPlanner();
  const resent = await updateStaff(db, adminA, user.id, { resendInviteLink: true });
  assert.equal(resent.mailDelivered, true, 'ローカル検証は受信箱への保存を送れたものとして扱う');
  assert.ok(await tokenFor(invitedEmail));
});

test('設定リンクの期限切れが分かり、利用中の人は初回設定待ちに戻せない', async () => {
  const { user } = await newPlanner();
  assert.equal((await expiredInviteIds(db, [user.id])).size, 0, '発行直後は期限内');
  await db
    .prepare(
      "UPDATE verification SET expiresAt=? WHERE value=? AND identifier LIKE 'reset-password:%'",
    )
    .bind(new Date(Date.now() - 1000).toISOString(), user.id)
    .run();
  assert.deepEqual([...(await expiredInviteIds(db, [user.id]))], [user.id], '過ぎたら期限切れ');
  await updateStaff(db, adminA, user.id, { resendInviteLink: true });
  assert.equal((await expiredInviteIds(db, [user.id])).size, 0, '再送で期限内に戻る');
  await db.prepare('DELETE FROM verification WHERE value=?').bind(user.id).run();
  assert.equal((await expiredInviteIds(db, [user.id])).size, 1, 'リンクが無い人も期限切れ');
  assert.equal((await expiredInviteIds(db, [])).size, 0);
  await assert.rejects(updateStaff(db, adminA, ids.plannerA, { status: 'invited' }), (e) =>
    status(e, 'UNPROCESSABLE'),
  );
  const { user: pending } = await newPlanner();
  await assert.rejects(updateStaff(db, adminA, pending.id, { status: 'active' }), (e) =>
    status(e, 'UNPROCESSABLE'),
  );
  assert.equal((await managedStaff(db, adminA, pending.id)).status, 'invited');
  assert.equal(
    (await updateStaff(db, adminA, pending.id, { status: 'suspended' })).status,
    'suspended',
  );
  // パスワードのある停止中の人は、初回設定待ちに変えられない
  await updateStaff(db, adminA, ids.plannerA2, { status: 'suspended' });
  try {
    await assert.rejects(updateStaff(db, adminA, ids.plannerA2, { status: 'invited' }), (e) =>
      status(e, 'UNPROCESSABLE'),
    );
  } finally {
    await updateStaff(db, adminA, ids.plannerA2, { status: 'active' });
  }
  assert.equal((await managedStaff(db, adminA, ids.plannerA2)).status, 'active');
});

test('パスワードを一度も設定していない停止中の人は、停止を解くと初回設定待ちに戻る', async () => {
  const { user } = await newPlanner();
  assert.equal(await hasPasswordSet(db, user.id), false);
  assert.equal(await hasPasswordSet(db, ids.plannerA2), true);
  await updateStaff(db, adminA, user.id, { status: 'suspended' });
  const back = await updateStaff(db, adminA, user.id, { status: 'active' });
  assert.equal(back.status, 'invited');
  assert.equal((await managedStaff(db, adminA, user.id)).status, 'invited');
  await updateStaff(db, adminA, user.id, { status: 'suspended' });
  assert.equal((await updateStaff(db, adminA, user.id, { status: 'invited' })).status, 'invited');
});

test('メール変更は重複を拒否し、変更後は未確認に戻る', async () => {
  const { user } = await newPlanner();
  await assert.rejects(updateStaff(db, adminA, user.id, { email: 'plannera@example.test' }), (e) =>
    status(e, 'CONFLICT'),
  );
  const email = `${randomUUID()}@example.test`;
  await updateStaff(db, adminA, user.id, { email, displayName: '改名 一郎' });
  const row = await managedStaff(db, adminA, user.id);
  assert.equal(row.email, email);
  assert.equal(row.display_name, '改名 一郎');
  const logged = await db
    .prepare("SELECT count(*) n FROM audit_logs WHERE action='user.update' AND target_id=?")
    .bind(user.id)
    .first();
  assert.equal(logged.n, 1);
});

test('読んだ後に他の操作で停止された利用者を、古い値で利用中に戻さない', async () => {
  const { user } = await newPlanner();
  // 読み取りと書き込みの間に、別の管理者の停止が確定した場合を再現する。
  const racing = {
    prepare: (sql) => db.prepare(sql),
    batch: async (statements) => {
      await updateStaff(db, adminA, user.id, { status: 'suspended' });
      return db.batch(statements);
    },
  };
  await assert.rejects(updateStaff(racing, adminA, user.id, { displayName: '上書き' }), (e) =>
    status(e, 'CONFLICT'),
  );
  const row = await managedStaff(db, adminA, user.id);
  assert.equal(row.status, 'suspended');
  assert.equal(row.display_name, '新人 一郎');
});

test('編集中に初回設定が完了しても、招待中の古い状態で書き戻さない', async () => {
  const { user, email } = await newPlanner();
  const token = await tokenFor(email);
  const racing = {
    prepare: (sql) => db.prepare(sql),
    batch: async (statements) => {
      await completePasswordSetup(db, token, 'finished-during-edit');
      return db.batch(statements);
    },
  };
  await assert.rejects(updateStaff(racing, adminA, user.id, { displayName: '上書き' }), (e) =>
    status(e, 'CONFLICT'),
  );
  assert.equal((await managedStaff(db, adminA, user.id)).status, 'active');
  assert.equal((await signIn(email, 'finished-during-edit')).status, 200);
});

test('メール変更・停止・削除の後は、旧宛先へ送った設定リンクを使えない', async () => {
  for (const change of [
    (id) => updateStaff(db, adminA, id, { email: `${randomUUID()}@example.test` }),
    (id) => updateStaff(db, adminA, id, { status: 'suspended' }),
    (id) => deleteStaff(db, adminA, id),
  ]) {
    const { user, email } = await newPlanner();
    const token = await tokenFor(email);
    await change(user.id);
    await assert.rejects(completePasswordSetup(db, token, 'leaked-link-password'), (e) =>
      status(e, 'UNPROCESSABLE'),
    );
  }
  // 宛先を変えない更新では、設定リンクは有効なまま。
  const { user, email } = await newPlanner();
  const token = await tokenFor(email);
  await updateStaff(db, adminA, user.id, { displayName: '改名 二郎' });
  await completePasswordSetup(db, token, 'still-valid-password');
});

test('担当案件のある planner は引き継ぎ先なしでは削除できず、指定すると案件を移して論理削除する', async () => {
  await assert.rejects(deleteStaff(db, adminA, ids.adminA), (e) => status(e, 'UNPROCESSABLE'));
  await assert.rejects(deleteStaff(db, adminA, ids.plannerA), (e) => status(e, 'UNPROCESSABLE'));
  await assert.rejects(deleteStaff(db, adminA, ids.plannerA, ids.plannerB), (e) =>
    status(e, 'UNPROCESSABLE'),
  );
  await assert.rejects(deleteStaff(db, adminA, ids.plannerA, ids.suspended), (e) =>
    status(e, 'UNPROCESSABLE'),
  );
  await deleteStaff(db, adminA, ids.plannerA, ids.plannerA2);
  const moved = await db
    .prepare('SELECT primary_planner_id FROM wedding_cases WHERE id=?')
    .bind(ids.caseA)
    .first();
  assert.equal(moved.primary_planner_id, ids.plannerA2);
  // ほかの記録が指していれば行は残し、個人情報だけを消す。指していなければ行ごと消える。
  const profile = await db
    .prepare(
      'SELECT p.status,p.phone,u.name,u.email FROM user_profiles p JOIN "user" u ON u.id=p.id WHERE p.id=?',
    )
    .bind(ids.plannerA)
    .first();
  if (profile) {
    assert.equal(profile.status, 'deleted');
    assert.equal(profile.phone, null);
    assert.equal(profile.name, '削除された利用者');
    assert.match(profile.email, /@deleted\.invalid$/);
  }
  const account = await db
    .prepare('SELECT count(*) n FROM account WHERE userId=?')
    .bind(ids.plannerA)
    .first();
  assert.equal(account.n, 0);
  await assert.rejects(updateStaff(db, adminA, ids.plannerA, { displayName: 'x' }), (e) =>
    status(e, 'NOT_FOUND'),
  );
  const listed = await listStaff(db, adminA, {});
  assert.ok(!listed.rows.some((row) => row.id === ids.plannerA));
});

test('記録の無い職員は削除するとデータベースから消え、同じメールアドレスで登録し直せる', async () => {
  const { user, email } = await newPlanner();
  await deleteStaff(db, adminA, user.id);
  for (const table of ['user_profiles', '"user"'])
    assert.equal(
      (await db.prepare(`SELECT count(*) n FROM ${table} WHERE id=?`).bind(user.id).first()).n,
      0,
    );
  assert.equal(
    (await db.prepare('SELECT count(*) n FROM account WHERE userId=?').bind(user.id).first()).n,
    0,
  );
  await createStaff(db, adminA, { displayName: '再登録 三郎', email });
});

test('system_admin が登録した式場管理者を、system_admin が削除できる (#754)', async () => {
  const email = `${randomUUID()}@example.test`;
  const { user } = await createStaff(db, system, {
    displayName: '新任 管理者',
    email,
    venueId: ids.venueA,
  });
  assert.equal(user.role, 'admin');
  await deleteStaff(db, system, user.id);
  const listed = await listStaff(db, system, {});
  assert.ok(!listed.rows.some((row) => row.id === user.id));
});

test('アーカイブ済み案件だけの職員は引き継ぎなしで削除でき、式場管理者も担当・引き継ぎ先になれる', async () => {
  const solo = await newPlanner();
  await db
    .prepare(
      "INSERT INTO wedding_cases(id,venue_id,primary_planner_id,plan_type_id,case_code,wedding_date,guest_count,archived_at) VALUES ('case-archived',?,?,?,'A-ARC','2027-06-20',50,CURRENT_TIMESTAMP)",
    )
    .bind(ids.venueA, solo.user.id, ids.planA)
    .run();
  const archivedOnly = await managedStaff(db, adminA, solo.user.id);
  assert.equal((await handoverOptions(db, archivedOnly)).assignedCaseCount, 0);
  await deleteStaff(db, adminA, solo.user.id);

  const boss = await newPlanner();
  await db.prepare("UPDATE user_profiles SET role='admin' WHERE id=?").bind(boss.user.id).run();
  await db
    .prepare(
      "INSERT INTO wedding_cases(id,venue_id,primary_planner_id,plan_type_id,case_code,wedding_date,guest_count) VALUES ('case-boss',?,?,?,'A-BOSS','2027-06-20',50)",
    )
    .bind(ids.venueA, boss.user.id, ids.planA)
    .run();
  const target = await managedStaff(db, system, boss.user.id);
  const options = await handoverOptions(db, target);
  assert.equal(options.assignedCaseCount, 1);
  assert.ok(options.successors.some((o) => o.id === ids.adminA));
  await assert.rejects(deleteStaff(db, system, boss.user.id), (e) => status(e, 'UNPROCESSABLE'));
  await deleteStaff(db, system, boss.user.id, ids.adminA);
  const moved = await db
    .prepare("SELECT primary_planner_id FROM wedding_cases WHERE id='case-boss'")
    .first();
  assert.equal(moved.primary_planner_id, ids.adminA);
});

test('パスワード再設定は職員だけが対象で、再設定後は旧パスワードと旧セッションが無効になる', async () => {
  assert.equal(await passwordResettable(db, 'couplea@example.test'), false);
  assert.equal(await passwordResettable(db, 'suspended@example.test'), false);
  assert.equal(await passwordResettable(db, 'ADMINA@example.test'), true);
  await auth.api.requestPasswordReset({ body: { email: 'admina@example.test' } });
  await db
    .prepare(
      "INSERT INTO session(id,expiresAt,token,createdAt,updatedAt,userId) VALUES ('s-admin',?,?,?,?,?)",
    )
    .bind(Date.now() + 3600e3, randomUUID(), Date.now(), Date.now(), ids.adminA)
    .run();
  await completePasswordSetup(db, await tokenFor('admina@example.test'), 'new-admin-password');
  const left = await db
    .prepare('SELECT count(*) n FROM session WHERE userId=?')
    .bind(ids.adminA)
    .first();
  assert.equal(left.n, 0);
  assert.equal((await signIn('admina@example.test', 'new-admin-password')).status, 200);
});

test('式場を停止すると、その式場の職員・新郎新婦の新規ログインと既存セッションが止まり、戻すと使える', async () => {
  const impact = await venueSuspendImpactD1(db, system, ids.venueA);
  assert.ok(impact.staffCount >= 2 && impact.coupleCount >= 1 && impact.caseCount >= 1);
  await assert.rejects(venueSuspendImpactD1(db, adminA, ids.venueA), (e) => e.status === 403);
  const { email, password } = seeded.users.plannerA2;
  assert.equal((await signIn(email, password)).status, 200);
  await db
    .prepare(
      "INSERT INTO session(id,expiresAt,token,createdAt,updatedAt,userId) VALUES ('s-venue',?,?,?,?,?)",
    )
    .bind(Date.now() + 3600e3, randomUUID(), Date.now(), Date.now(), ids.plannerA2)
    .run();
  const sessionCount = async () =>
    (
      await db
        .prepare(
          'SELECT count(*) n FROM session WHERE userId IN (SELECT id FROM user_profiles WHERE venue_id=?)',
        )
        .bind(ids.venueA)
        .first()
    ).n;
  const authUser = (id) => ({ id, name: '検証', email: 'x@example.test' });
  const who = [ids.plannerA2, ids.adminA, ids.coupleA];
  for (const id of who)
    assert.equal((await resolveProfileState(db, authUser(id))).state, 'active', id);
  const before = await sessionCount();
  assert.ok(before > 0);
  await updateVenueD1(db, system, ids.venueA, { active: false });
  // セッションは残す。残っていても、職員・新郎新婦のどの利用者も停止の理由つきで止まる。
  assert.equal(await sessionCount(), before);
  for (const id of who)
    assert.deepEqual(await resolveProfileState(db, authUser(id)), {
      state: 'inactive',
      reason: 'venue_suspended',
    });
  assert.notEqual((await signIn(email, password)).status, 200);
  const other = seeded.users.plannerB;
  assert.equal((await signIn(other.email, other.password)).status, 200);
  assert.equal((await resolveProfileState(db, authUser(ids.plannerB))).state, 'active');
  // 名前の変更だけでは、停止前のセッションを消さない・復活させない
  const { name } = await db.prepare('SELECT name FROM venues WHERE id=?').bind(ids.venueA).first();
  await updateVenueD1(db, system, ids.venueA, { name });
  assert.equal(await sessionCount(), before);
  await updateVenueD1(db, system, ids.venueA, { active: true });
  // 戻したときに停止前のセッションは消え、ログインし直す
  assert.equal(await sessionCount(), 0);
  assert.equal((await signIn(email, password)).status, 200);
});

test('削除した利用者のメールアドレスは、行が残っていても空き、同じアドレスで登録し直せる', async () => {
  // 前のテストで plannerA は削除済みのため、発言を残した職員をここで作って確かめる。
  const { user, email } = await newPlanner();
  await db
    .prepare(
      'INSERT INTO case_messages(id,case_id,sender_user_id,body_enc,created_at) VALUES (?,?,?,?,?)',
    )
    .bind(randomUUID(), ids.caseA, user.id, encryptPii('削除前の発言'), '2026-11-01T00:00:00.000Z')
    .run();
  await deleteStaff(db, adminA, user.id);
  const kept = await db
    .prepare('SELECT p.status,u.email FROM user_profiles p JOIN "user" u ON u.id=p.id WHERE p.id=?')
    .bind(user.id)
    .first();
  assert.equal(kept.status, 'deleted', '発言が指しているので行は残る');
  assert.notEqual(kept.email, email);
  const created = await createStaff(db, adminA, { displayName: '再登録', email });
  assert.ok(created.user.id);
  assert.notEqual(created.user.id, user.id);
});
