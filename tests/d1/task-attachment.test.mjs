// #875: プランナーがやることに付けたPDFを、同じ案件の新郎新婦だけが開ける
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { ids, seedAppFixtures } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import { purgeCasesD1 } from '../../src/lib/d1/case-purge.ts';
import {
  attachTaskPdf,
  detachTaskPdf,
  downloadFile,
  isPdf,
  uploadFile,
} from '../../src/lib/d1/files.ts';
import { addTask, submitTask } from '../../src/lib/d1/tasks.ts';

let platform, db, bucket;
const coupleA = { id: ids.coupleA },
  coupleB = { id: ids.coupleB },
  plannerA = { id: ids.plannerA },
  plannerB = { id: ids.plannerB };

before(async () => {
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  db = platform.env.DB;
  bucket = platform.env.FILES;
  const files = (await readdir('cloudflare/migrations')).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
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

const pdf = (name, body = 'schedule') =>
  new File([`%PDF-1.4\n${body}`], name, { type: 'application/pdf' });
const attach = async (user, taskId, name, caseId = ids.caseA) => {
  const file = pdf(name);
  return attachTaskPdf(db, bucket, user, caseId, taskId, file, await file.arrayBuffer());
};
const newTask = async (submissionFormat = 'none') =>
  (
    await addTask(db, plannerA, ids.caseA, {
      title: '当日の進行表の確認',
      submissionFormat,
      allowedFileTypes: submissionFormat === 'file' ? ['png'] : [],
      options: {},
      importance: 'normal',
      isRequired: true,
      dueDate: '2027-06-06',
    })
  ).id;
const attachmentOf = async (taskId) =>
  (
    await db
      .prepare('SELECT attachment_file_id AS id FROM case_tasks WHERE id=?')
      .bind(taskId)
      .first()
  ).id;
const status = (promise) =>
  promise.then(
    () => 200,
    (error) => error.status,
  );

test('PDFかどうかは拡張子・MIME・先頭のバイトをすべて見る', async () => {
  const check = async (file) => isPdf(file, await file.arrayBuffer());
  assert.equal(await check(pdf('進行表.pdf')), true);
  assert.equal(await check(pdf('進行表.PDF')), true);
  assert.equal(await check(pdf('進行表.png')), false);
  assert.equal(await check(new File(['%PDF-1.4'], 'a.pdf', { type: 'image/png' })), false);
  assert.equal(await check(new File(['<html>'], 'a.pdf', { type: 'application/pdf' })), false);
});

test('担当プランナーが付けたPDFは、同じ案件の新郎新婦が開ける', async () => {
  const taskId = await newTask();
  const { fileId, originalFilename } = await attach(plannerA, taskId, '当日の進行表.pdf');
  assert.equal(originalFilename, '当日の進行表.pdf');
  assert.equal(await attachmentOf(taskId), fileId);
  const opened = await downloadFile(db, bucket, coupleA, fileId, false);
  assert.equal((await opened.json()).fileName, '当日の進行表.pdf');
  const raw = await downloadFile(db, bucket, coupleA, fileId, true);
  assert.match(await raw.text(), /^%PDF-/);
});

test('案件の外の人は付ける・開く・外すのどれもできない', async () => {
  const taskId = await newTask();
  const { fileId } = await attach(plannerA, taskId, 'a.pdf');
  assert.equal(await status(downloadFile(db, bucket, coupleB, fileId, false)), 404);
  assert.equal(await status(downloadFile(db, bucket, plannerB, fileId, false)), 404);
  assert.equal(await status(attach(plannerB, taskId, 'b.pdf')), 404);
  // 新郎新婦は付けられない
  assert.equal(await status(attach(coupleA, taskId, 'c.pdf')), 403);
  // 案件 id と やること の組み合わせが合わなければ付けない
  assert.equal(await status(attach(plannerA, taskId, 'd.pdf', ids.caseA2)), 404);
  assert.equal(await status(detachTaskPdf(db, bucket, plannerB, ids.caseA, taskId)), 404);
  assert.equal(await attachmentOf(taskId), fileId);
});

test('差し替えると古いPDFは行も実体も消え、外すと何も残らない', async () => {
  const taskId = await newTask();
  const first = (await attach(plannerA, taskId, '1.pdf')).fileId;
  const second = (await attach(plannerA, taskId, '2.pdf')).fileId;
  assert.equal(await attachmentOf(taskId), second);
  assert.equal(
    await db.prepare('SELECT 1 FROM storage_files WHERE id=?').bind(first).first(),
    null,
  );
  assert.equal(await bucket.head(first), null);
  await detachTaskPdf(db, bucket, plannerA, ids.caseA, taskId);
  assert.equal(await attachmentOf(taskId), null);
  assert.equal(
    await db.prepare('SELECT 1 FROM storage_files WHERE id=?').bind(second).first(),
    null,
  );
  assert.equal(await bucket.head(second), null);
});

test('付け外しで やること の version は変わらない（入力中の提出を競合させない）', async () => {
  const taskId = await newTask();
  const version = async () =>
    (await db.prepare('SELECT version FROM case_tasks WHERE id=?').bind(taskId).first()).version;
  const before = await version();
  await attach(plannerA, taskId, 'v.pdf');
  await detachTaskPdf(db, bucket, plannerA, ids.caseA, taskId);
  assert.equal(await version(), before);
});

test('プランナーのPDFは新郎新婦の提出物として出せない', async () => {
  const taskId = await newTask('file');
  const { fileId } = await attach(plannerA, taskId, 'plan.pdf');
  await assert.rejects(
    submitTask(db, coupleA, taskId, { submissionType: 'file', fileId, draft: false }),
    (error) => error.status === 400,
  );
  // 自分でアップロードした画像は出せる
  const image = new File(['png'], 'a.png', { type: 'image/png' });
  const own = await uploadFile(db, bucket, coupleA, taskId, image, await image.arrayBuffer());
  await submitTask(db, coupleA, taskId, {
    submissionType: 'file',
    fileId: own.fileId,
    draft: false,
  });
});

test('アーカイブ済みの案件には付けられない', async () => {
  const taskId = await newTask();
  await db
    .prepare('UPDATE wedding_cases SET archived_at=? WHERE id=?')
    .bind('2026-01-01', ids.caseA)
    .run();
  try {
    assert.equal(await status(attach(plannerA, taskId, 'x.pdf')), 404);
  } finally {
    await db.prepare('UPDATE wedding_cases SET archived_at=NULL WHERE id=?').bind(ids.caseA).run();
  }
});

test('案件の削除はPDFの付いたやることがあっても止まらない', async () => {
  const taskId = await newTask();
  const { fileId } = await attach(plannerA, taskId, 'purge.pdf');
  await db
    .prepare('UPDATE wedding_cases SET archived_at=? WHERE id=?')
    .bind('2020-01-01', ids.caseA)
    .run();
  // 一部でも失敗すると BatchFailure を投げる
  await purgeCasesD1(db, bucket);
  assert.equal(await attachmentOf(taskId), null);
  assert.equal(await bucket.head(fileId), null);
});
