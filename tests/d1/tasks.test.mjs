import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { ids, seedAppFixtures } from '../../scripts/d1-fixtures.mjs';
import { encryptPii, readPii } from '../../src/lib/crypto.ts';
import { patchCase, caseRow } from '../../src/lib/d1/cases.ts';
import {
  taskRow,
  submitTask,
  reviewSubmission,
  submissionRow,
  taskList,
  taskStatusCounts,
  pendingSubmissions,
  latestSubmission,
  lastReviewedSubmission,
  addTask,
} from '../../src/lib/d1/tasks.ts';
import { getCurrentRiskD1, recalculateCaseRiskD1 } from '../../src/lib/d1/risk.ts';
import { listMessages } from '../../src/lib/d1/messages.ts';

let platform, db;
const actor = (id) => ({ id });
const couple = actor(ids.coupleA),
  planner = actor(ids.plannerA);
const task = 'task-caseA';
const answer = (textValue = '回答') => ({ submissionType: 'text', textValue, draft: false });
before(async () => {
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  db = platform.env.DB;
  for (const file of [
    '0001_auth.sql',
    '0002_cases.sql',
    '0003_onboarding.sql',
    '0004_tasks.sql',
    '0005_notifications.sql',
    '0012_risk.sql',
    '0022_follow.sql',
    '0028_case_messages.sql',
    '0029_chat_links.sql',
    '0044_task_attachment.sql',
  ]) {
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
});
after(async () => platform?.dispose());

test('一時保存→提出→差し戻し→再提出→確認、暗号化と履歴を保つ', async () => {
  // 案件詳細のやること表が持つ、提出内容の画面へ移るための id（#747）
  const linkedId = async () =>
    (await caseRow(db, planner, ids.caseA)).case_tasks.find((t) => t.id === task).submission_id;
  assert.equal(await linkedId(), null);
  const draft = await submitTask(db, couple, task, { ...answer('下書き'), draft: true });
  assert.equal(await linkedId(), null);
  assert.equal((await taskRow(db, couple, task)).status, 'not_started');
  await assert.rejects(submissionRow(db, planner, draft.id), { code: 'NOT_FOUND' });
  const first = await submitTask(db, couple, task, answer('最初の回答'));
  assert.equal(first.id, draft.id);
  await assert.rejects(submitTask(db, couple, task, { ...answer(), draft: true }), { status: 422 });
  const pendingFirst = await pendingSubmissions(db, planner, 0);
  assert.equal(pendingFirst.count, 1);
  // 初回の提出は再提出ではない（#344）
  assert.equal(pendingFirst.data[0].resubmitted, false);
  // 案件で絞り込める。別の案件で絞れば出ない
  assert.equal((await pendingSubmissions(db, planner, 0, ids.caseA)).count, 1);
  assert.equal((await pendingSubmissions(db, planner, 0, 'case-none')).count, 0);
  assert.equal(await linkedId(), first.id);
  await assert.rejects(
    reviewSubmission(db, planner, first.id, {
      baseSubmittedAt: first.submittedAt,
      decision: 'needs_fix',
    }),
    {
      code: 'VALIDATION_ERROR',
    },
  );
  await reviewSubmission(db, planner, first.id, {
    baseSubmittedAt: first.submittedAt,
    decision: 'needs_fix',
    comment: '人数を追記',
  });
  assert.equal((await taskRow(db, couple, task)).status, 'needs_fix');
  assert.equal(await linkedId(), first.id);
  // 出し直しの下書き中は、下書きではなく差し戻した提出を指し、その画面を開ける
  await submitTask(db, couple, task, { ...answer('修正の下書き'), draft: true });
  assert.equal(await linkedId(), first.id);
  assert.equal((await submissionRow(db, planner, first.id)).review_status, 'needs_fix');
  const second = await submitTask(db, couple, task, answer('修正した回答'));
  assert.equal(await linkedId(), second.id);
  assert.notEqual(second.id, first.id);
  // 再提出の確認画面には直前の差し戻しを添え、初回の提出には何も付けない（#779）
  const resubmitted = (await submissionRow(db, planner, second.id)).previous_return;
  assert.equal(resubmitted.planner_feedback, '人数を追記');
  assert.ok(resubmitted.reviewed_at);
  assert.ok(resubmitted.reviewer_name);
  assert.equal((await submissionRow(db, planner, first.id)).previous_return, null);
  // 差し戻し後の出し直しは、確認待ち一覧で「再提出」として示す（#344）
  const pendingSecond = await pendingSubmissions(db, planner, 0);
  assert.deepEqual(
    pendingSecond.data.map((row) => [row.id, row.resubmitted]),
    [[second.id, true]],
  );
  await assert.rejects(
    reviewSubmission(db, planner, first.id, {
      baseSubmittedAt: first.submittedAt,
      decision: 'confirmed',
    }),
    {
      status: 409,
    },
  );
  await reviewSubmission(db, planner, second.id, {
    baseSubmittedAt: second.submittedAt,
    decision: 'confirmed',
  });
  assert.equal((await taskRow(db, couple, task)).status, 'confirmed');
  assert.equal(await linkedId(), second.id);
  const stored = await db
    .prepare('SELECT * FROM task_submissions WHERE id=?')
    .bind(second.id)
    .first();
  assert.notEqual(stored.text_value, '修正した回答');
  assert.equal(readPii(stored.text_value), '修正した回答');
  assert.equal((await pendingSubmissions(db, planner, 0)).count, 0);
  assert.equal(
    (
      await db
        .prepare('SELECT COUNT(*) n FROM task_submissions WHERE case_task_id=? AND is_latest=1')
        .bind(task)
        .first()
    ).n,
    1,
  );
});

test('他式場・同式場の別担当・ロール偽装・停止・アーカイブをDB現在値で拒否', async () => {
  for (const id of [ids.plannerB, ids.plannerA2, ids.coupleB]) {
    await assert.rejects(taskRow(db, { id, role: 'system_admin' }, task), { code: 'NOT_FOUND' });
  }
  // system_admin は案件を扱わない。宿題も見えない
  await assert.rejects(taskRow(db, actor(ids.system), task), { code: 'NOT_FOUND' });
  assert.equal((await taskRow(db, actor(ids.adminA), task)).id, task);
  await assert.rejects(submitTask(db, planner, task, answer()), { code: 'FORBIDDEN' });
  await assert.rejects(submitTask(db, actor(ids.coupleB), task, answer()), { code: 'NOT_FOUND' });
  assert.equal((await taskList(db, actor(ids.coupleB), ['confirmed'], 0)).length, 0);
  // 件数も一覧と同じ範囲だけを数える（他カップルの確認済は入らない）
  assert.equal((await taskStatusCounts(db, couple)).confirmed, 1);
  assert.equal((await taskStatusCounts(db, actor(ids.coupleB))).confirmed, undefined);
  await assert.rejects(taskStatusCounts(db, planner), { code: 'FORBIDDEN' });
  await db
    .prepare("UPDATE user_profiles SET status='suspended' WHERE id=?")
    .bind(ids.coupleA)
    .run();
  await assert.rejects(submitTask(db, couple, task, answer()), { code: 'FORBIDDEN' });
  await db.prepare("UPDATE user_profiles SET status='active' WHERE id=?").bind(ids.coupleA).run();
  await db
    .prepare('UPDATE wedding_cases SET archived_at=CURRENT_TIMESTAMP WHERE id=?')
    .bind(ids.caseA)
    .run();
  await assert.rejects(submitTask(db, couple, task, answer()), { code: 'NOT_FOUND' });
  await db.prepare('UPDATE wedding_cases SET archived_at=NULL WHERE id=?').bind(ids.caseA).run();
});

test('同時再提出・同時確認は整合性と最新1件を維持', async () => {
  const results = await Promise.allSettled([
    submitTask(db, couple, task, answer('並行1')),
    submitTask(db, couple, task, answer('並行2')),
  ]);
  assert.ok(results.some((r) => r.status === 'fulfilled'));
  for (const r of results) if (r.status === 'rejected') assert.equal(r.reason.status, 409);
  const latest = await db
    .prepare('SELECT id,submitted_at FROM task_submissions WHERE case_task_id=? AND is_latest=1')
    .bind(task)
    .first();
  const reviews = await Promise.allSettled([
    reviewSubmission(db, planner, latest.id, {
      baseSubmittedAt: latest.submitted_at,
      decision: 'confirmed',
    }),
    reviewSubmission(db, planner, latest.id, {
      baseSubmittedAt: latest.submitted_at,
      decision: 'needs_fix',
      comment: '再確認',
    }),
  ]);
  assert.equal(reviews.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(reviews.find((r) => r.status === 'rejected').reason.status, 409);
  const row = await submissionRow(db, planner, latest.id);
  assert.equal(row.case_tasks.status, row.review_status);
});

test('途中のDB例外では提出・状態・監査をまとめて巻き戻す', async () => {
  const beforeTask = await taskRow(db, couple, task);
  const beforeRows = (await db.prepare('SELECT * FROM task_submissions ORDER BY id').all()).results;
  await db
    .prepare(
      "CREATE TRIGGER fail_task_audit BEFORE INSERT ON case_audit BEGIN SELECT RAISE(ABORT,'test rollback'); END",
    )
    .run();
  try {
    await assert.rejects(submitTask(db, couple, task, answer('ロールバック対象')));
  } finally {
    await db.prepare('DROP TRIGGER fail_task_audit').run();
  }
  assert.deepEqual(await taskRow(db, couple, task), beforeTask);
  assert.deepEqual(
    (await db.prepare('SELECT * FROM task_submissions ORDER BY id').all()).results,
    beforeRows,
  );
});

test('相手の下書きを読み込んで引き継ぎ、スタッフには見せず、裏で進んだら409', async () => {
  const partner = randomUUID();
  await db
    .prepare(
      'INSERT INTO "user"(id,name,email,emailVerified,createdAt,updatedAt) VALUES(?,?,?,1,0,0)',
    )
    .bind(partner, '新郎', partner + '@example.test')
    .run();
  await db
    .prepare("INSERT INTO user_profiles(id,venue_id,role,status) VALUES(?,?,'couple','active')")
    .bind(partner, ids.venueA)
    .run();
  await db
    .prepare("UPDATE couple_profiles SET user_id=? WHERE case_id=? AND partner_role='groom'")
    .bind(partner, ids.caseA)
    .run();
  const draft = await submitTask(db, couple, task, { ...answer('本人の下書き'), draft: true });
  const seen = await latestSubmission(db, actor(partner), task);
  assert.equal(seen.review_status, 'draft');
  assert.equal(seen.submitted_by, couple.id);
  assert.equal(await latestSubmission(db, planner, task), null);
  await assert.rejects(submissionRow(db, planner, draft.id), { code: 'NOT_FOUND' });
  await assert.rejects(
    submitTask(db, actor(partner), task, { ...answer('古い版'), baseSubmittedAt: null }),
    { status: 409 },
  );
  const submitted = await submitTask(db, actor(partner), task, {
    ...answer('新郎から提出'),
    baseSubmittedAt: seen.submitted_at,
  });
  await assert.rejects(
    submitTask(db, couple, task, {
      ...answer('古い版'),
      draft: false,
      baseSubmittedAt: seen.submitted_at,
    }),
    { status: 409 },
  );
  assert.equal(submitted.id, draft.id);
  assert.equal((await latestSubmission(db, couple, task)).submitted_by, partner);
});

test('検証後にアカウント停止・担当変更されても部分書込みせず409にする', async () => {
  const beforeRows = (await db.prepare('SELECT * FROM task_submissions ORDER BY id').all()).results;
  const racing = {
    prepare: db.prepare.bind(db),
    batch: async (statements) => {
      await db
        .prepare("UPDATE user_profiles SET status='suspended' WHERE id=?")
        .bind(ids.coupleA)
        .run();
      return db.batch(statements);
    },
  };
  try {
    await assert.rejects(submitTask(racing, couple, task, answer('失効後の回答')), { status: 409 });
  } finally {
    await db.prepare("UPDATE user_profiles SET status='active' WHERE id=?").bind(ids.coupleA).run();
  }
  assert.deepEqual(
    (await db.prepare('SELECT * FROM task_submissions ORDER BY id').all()).results,
    beforeRows,
  );
});

test('案件の日程変更と提出が競合しても古い期限・状態で上書きしない', async () => {
  const staff = { id: ids.plannerA, role: 'planner', venueId: ids.venueA };
  const before = await caseRow(db, staff, ids.caseA);
  let submitted = false;
  const racing = {
    prepare: db.prepare.bind(db),
    batch: async (statements) => {
      if (!submitted) {
        submitted = true;
        await submitTask(db, couple, task, answer('日程変更との競合'));
      }
      return db.batch(statements);
    },
  };
  await assert.rejects(
    patchCase(racing, staff, ids.caseA, { weddingDate: '2027-07-20', confirmed: true }),
    { status: 409 },
  );
  assert.equal((await caseRow(db, staff, ids.caseA)).wedding_date, before.wedding_date);
  assert.equal((await taskRow(db, couple, task)).status, 'submitted');
});

// システムメッセージ（#チャット連携）。専用のやることで、操作ごとに1件だけ流れることを確かめる
const chatEvents = async (taskId) =>
  (await listMessages(db, planner, ids.caseA, { limit: 50 })).items
    .filter((m) => m.kind === 'system' && m.refs.some((r) => r.id === taskId))
    .map((m) => m.eventType);
const newTask = async () =>
  (
    await addTask(db, planner, ids.caseA, {
      title: 'チャット連携の確認',
      submissionFormat: 'text',
      allowedFileTypes: [],
      options: {},
      importance: 'normal',
      isRequired: true,
      dueDate: '2027-05-01',
    })
  ).id;

test('提出するとシステムメッセージが1件流れ、下書きでは流れない', async () => {
  const id = await newTask();
  await submitTask(db, couple, id, { ...answer('下書き'), draft: true });
  assert.deepEqual(await chatEvents(id), []);
  await submitTask(db, couple, id, answer('提出'));
  assert.deepEqual(await chatEvents(id), ['task_submitted']);
  const message = (await listMessages(db, planner, ids.caseA, { limit: 50 })).items.find((m) =>
    m.refs.some((r) => r.id === id),
  );
  assert.equal(message.body, 'coupleAさんが『チャット連携の確認』を提出しました');
  assert.equal(message.senderUserId, null);
});

test('システムメッセージを作れなくても、提出は成功する', async () => {
  const id = await newTask();
  await db
    .prepare(
      "CREATE TRIGGER fail_chat_message BEFORE INSERT ON case_messages BEGIN SELECT RAISE(ABORT,'test chat'); END",
    )
    .run();
  try {
    await submitTask(db, couple, id, answer('提出'));
  } finally {
    await db.prepare('DROP TRIGGER fail_chat_message').run();
  }
  assert.equal((await taskRow(db, couple, id)).status, 'submitted');
  assert.deepEqual(await chatEvents(id), []);
});

test('承認と差し戻しもシステムメッセージが1件ずつ流れ、操作者の名前が付く', async () => {
  const id = await newTask();
  const first = await submitTask(db, couple, id, answer('1回目'));
  await reviewSubmission(db, planner, first.id, {
    baseSubmittedAt: first.submittedAt,
    decision: 'needs_fix',
    comment: '直して',
  });
  const second = await submitTask(db, couple, id, answer('2回目'));
  await reviewSubmission(db, planner, second.id, {
    baseSubmittedAt: second.submittedAt,
    decision: 'confirmed',
  });
  assert.deepEqual(await chatEvents(id), [
    'task_submitted',
    'task_returned',
    'task_submitted',
    'task_approved',
  ]);
  const bodies = (await listMessages(db, couple, ids.caseA, { limit: 50 })).items
    .filter((m) => m.refs.some((r) => r.id === id))
    .map((m) => m.body);
  assert.equal(bodies[1], 'plannerAさんが『チャット連携の確認』の修正をお願いしました');
  assert.equal(bodies[3], 'plannerAさんが『チャット連携の確認』を確認済みにしました');
});

test('不備ありと確認済みは新郎新婦のお知らせに届き、コメントも載る', async () => {
  const id = await newTask();
  const notices = async () =>
    (
      await db
        .prepare(
          "SELECT recipient_user_id,notification_type,title,body FROM notifications WHERE link_path=? AND notification_type<>'task_added' ORDER BY rowid",
        )
        .bind(`/mypage/tasks/${id}`)
        .all()
    ).results;
  const first = await submitTask(db, couple, id, answer('1回目'));
  await reviewSubmission(db, planner, first.id, {
    baseSubmittedAt: first.submittedAt,
    decision: 'needs_fix',
    comment: '人数を追記',
  });
  const [returned] = await notices();
  assert.equal(returned.recipient_user_id, ids.coupleA);
  assert.equal(returned.notification_type, 'needs_fix');
  assert.equal(returned.title, '「チャット連携の確認」の修正のお願い');
  assert.match(returned.body, /人数を追記/);
  const second = await submitTask(db, couple, id, answer('2回目'));
  await reviewSubmission(db, planner, second.id, {
    baseSubmittedAt: second.submittedAt,
    decision: 'confirmed',
  });
  const confirmed = (await notices()).at(-1);
  assert.equal(confirmed.notification_type, 'info');
  assert.equal(confirmed.title, '「チャット連携の確認」を確認しました');
});

test('提出と確認のあとに遅れの度合いが計算し直される', async () => {
  await db
    .prepare(
      "INSERT INTO case_tasks(id,case_id,title,due_date,status,importance,submission_format) VALUES ('task-risk-recalc',?,'期限超過のやること','2020-01-01','not_started','normal','text')",
    )
    .bind(ids.caseA)
    .run();
  const reasons = async () =>
    (await getCurrentRiskD1(db, ids.caseA))?.reasons.map((r) => r.conditionKey) ?? [];
  await recalculateCaseRiskD1(db, ids.caseA);
  assert.ok((await reasons()).includes('task_overdue'));
  // 提出: 未提出ではなくなり、期限超過の理由が消える
  const submitted = await submitTask(db, couple, 'task-risk-recalc', answer('提出'));
  assert.ok(!(await reasons()).includes('task_overdue'));
  // 差し戻し: 不備ありの理由が加わる
  await reviewSubmission(db, planner, submitted.id, {
    baseSubmittedAt: submitted.submittedAt,
    decision: 'needs_fix',
    comment: '直して',
  });
  assert.ok((await reasons()).includes('needs_fix_exists'));
  // 再提出と確認: 不備ありの理由が消える
  const again = await submitTask(db, couple, 'task-risk-recalc', answer('再提出'));
  await reviewSubmission(db, planner, again.id, {
    baseSubmittedAt: again.submittedAt,
    decision: 'confirmed',
  });
  assert.ok(!(await reasons()).includes('needs_fix_exists'));
});

test('遅れの度合いを計算し直せなくても、提出と確認は成功する', async () => {
  const id = await newTask();
  await db
    .prepare(
      "CREATE TRIGGER fail_risk_snapshot BEFORE INSERT ON risk_score_snapshots BEGIN SELECT RAISE(ABORT,'test risk'); END",
    )
    .run();
  try {
    const submitted = await submitTask(db, couple, id, answer('提出'));
    await reviewSubmission(db, planner, submitted.id, {
      baseSubmittedAt: submitted.submittedAt,
      decision: 'confirmed',
    });
  } finally {
    await db.prepare('DROP TRIGGER fail_risk_snapshot').run();
  }
  assert.equal((await taskRow(db, couple, id)).status, 'confirmed');
});

// #743: 画面を開いた後の変更に気づかないまま確定・再提出させない
test('確認画面を開いた後に出し直されたら、確認は409になり何も登録しない', async () => {
  const id = await newTask();
  const seen = await submitTask(db, couple, id, answer('見ていた内容'));
  // submitted_at が同じミリ秒にならないようにする
  await new Promise((resolve) => setTimeout(resolve, 2));
  const replaced = await submitTask(db, couple, id, answer('出し直した内容'));
  assert.equal(replaced.id, seen.id);
  await assert.rejects(
    reviewSubmission(db, planner, seen.id, {
      baseSubmittedAt: seen.submittedAt,
      decision: 'confirmed',
    }),
    { status: 409, message: /提出内容が変わりました/ },
  );
  assert.equal((await submissionRow(db, planner, seen.id)).review_status, 'submitted');
  assert.equal((await taskRow(db, couple, id)).status, 'submitted');
  await reviewSubmission(db, planner, seen.id, {
    baseSubmittedAt: replaced.submittedAt,
    decision: 'confirmed',
  });
  assert.equal((await taskRow(db, couple, id)).status, 'confirmed');
});

test('提出画面を開いた後に差し戻し・確認されたら、再提出も一時保存も409になる', async () => {
  for (const review of [{ decision: 'needs_fix', comment: '直して' }, { decision: 'confirmed' }]) {
    const id = await newTask();
    const seen = await submitTask(db, couple, id, answer('1回目'));
    const base = { baseSubmittedAt: seen.submittedAt, baseReviewStatus: 'submitted' };
    await reviewSubmission(db, planner, seen.id, {
      baseSubmittedAt: seen.submittedAt,
      ...review,
    });
    for (const draft of [false, true])
      await assert.rejects(submitTask(db, couple, id, { ...answer('2回目'), ...base, draft }), {
        status: 409,
        message: /プランナーの確認が済みました/,
      });
    assert.equal((await latestSubmission(db, couple, id)).id, seen.id);
    assert.equal((await taskRow(db, couple, id)).status, review.decision);
    // 開き直して結果を見た後なら出し直せる
    await submitTask(db, couple, id, {
      ...answer('2回目'),
      ...base,
      baseReviewStatus: review.decision,
    });
    assert.equal((await taskRow(db, couple, id)).status, 'submitted');
  }
});

// #744: 出し直しの下書きが最新になっても、確認された提出を読める
test('差し戻し・確認済みのあとに一時保存しても、コメントと確認済みの回答を下書きと分けて読める', async () => {
  const id = await newTask();
  await submitTask(db, couple, id, { ...answer('最初の下書き'), draft: true });
  assert.equal(await lastReviewedSubmission(db, couple, id), null);
  for (const review of [
    { decision: 'needs_fix', comment: '人数を追記' },
    { decision: 'confirmed', comment: 'ありがとうございます' },
  ]) {
    const text = `${review.decision}になる回答`;
    const submitted = await submitTask(db, couple, id, answer(text));
    await reviewSubmission(db, planner, submitted.id, {
      baseSubmittedAt: submitted.submittedAt,
      ...review,
    });
    // 提出の時刻が同じミリ秒にならないようにする
    await new Promise((resolve) => setTimeout(resolve, 2));
    await submitTask(db, couple, id, { ...answer('書きかけ'), draft: true });
    const latest = await latestSubmission(db, couple, id);
    assert.equal(latest.review_status, 'draft');
    assert.equal(readPii(latest.text_value), '書きかけ');
    const reviewed = await lastReviewedSubmission(db, couple, id);
    assert.equal(reviewed.id, submitted.id);
    assert.equal(reviewed.review_status, review.decision);
    assert.equal(reviewed.planner_feedback, review.comment);
    assert.equal(readPii(reviewed.text_value), text);
    assert.equal((await taskRow(db, couple, id)).status, review.decision);
  }
  await assert.rejects(lastReviewedSubmission(db, actor(ids.coupleB), id), { code: 'NOT_FOUND' });
});
