// #745: 差し替えた古い添付を消し、過去の提出の添付は残す
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { ids, seedAppFixtures } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import { removeReplacedFile, uploadFile } from '../../src/lib/d1/files.ts';
import { addTask, reviewSubmission, submitTask } from '../../src/lib/d1/tasks.ts';

let platform, db, bucket;
const couple = { id: ids.coupleA },
  planner = { id: ids.plannerA };

before(async () => {
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  db = platform.env.DB;
  bucket = platform.env.FILES;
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

const newFileTask = async () =>
  (
    await addTask(db, planner, ids.caseA, {
      title: '名簿の提出',
      submissionFormat: 'file',
      allowedFileTypes: ['csv'],
      options: {},
      importance: 'normal',
      isRequired: true,
      dueDate: '2027-05-01',
    })
  ).id;
const upload = async (taskId, name) => {
  const file = new File([name], name, { type: 'text/csv' });
  return (await uploadFile(db, bucket, couple, taskId, file, await file.arrayBuffer())).fileId;
};
// 提出API（/api/tasks/{taskId}/submit）と同じ順で、確定してから外れた添付を消す
const submit = async (taskId, fileId, draft = false) => {
  const result = await submitTask(db, couple, taskId, { submissionType: 'file', fileId, draft });
  if (result.replacedFileId) await removeReplacedFile(db, bucket, result.replacedFileId);
  return result;
};
const review = (submitted, decision) =>
  reviewSubmission(db, planner, submitted.id, {
    baseSubmittedAt: submitted.submittedAt,
    decision,
    comment: '確認しました',
  });
const assertStored = async (taskId, expected) => {
  const { results } = await db
    .prepare('SELECT id FROM storage_files WHERE task_id=?')
    .bind(taskId)
    .all();
  assert.deepEqual(results.map((r) => r.id).sort(), [...expected].sort());
  for (const id of expected) assert.ok(await bucket.head(id), `${id} の実体が残っている`);
};

test('一時保存と提出で差し替えた古い添付は、storage_files と R2 から消える', async () => {
  const taskId = await newFileTask();
  const files = [];
  for (const [name, draft] of [
    ['1.csv', true],
    ['2.csv', true],
    ['3.csv', false],
    ['4.csv', false],
  ]) {
    files.push(await upload(taskId, name));
    await submit(taskId, files.at(-1), draft);
  }
  await assertStored(taskId, [files[3]]);
  for (const old of files.slice(0, 3)) assert.equal(await bucket.head(old), null);
  // 同じ添付のまま出し直しても消えない
  await submit(taskId, files[3]);
  await assertStored(taskId, [files[3]]);
});

test('差し戻し・確認済みの提出が参照している添付は消えない', async () => {
  const taskId = await newFileTask();
  const returned = await upload(taskId, 'returned.csv');
  await review(await submit(taskId, returned), 'needs_fix');
  // 差し戻された添付のまま一時保存してから差し替える
  await submit(taskId, returned, true);
  const confirmed = await upload(taskId, 'confirmed.csv');
  await review(await submit(taskId, confirmed), 'confirmed');
  const draft = await upload(taskId, 'draft.csv');
  await submit(taskId, draft, true);
  await assertStored(taskId, [returned, confirmed, draft]);
  // 出し直しの下書きから添付を外すと、下書きの添付だけが消える
  await submit(taskId, null, true);
  await assertStored(taskId, [returned, confirmed]);
  assert.equal(await bucket.head(draft), null);
});
