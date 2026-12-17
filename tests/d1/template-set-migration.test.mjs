import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { ids, seedAppFixtures } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';

// Issue #389: 0041 で ai_jobs の case_id を NULL 可にし template_set を足す。作り直しで既存の行と参照が消えないこと。
const dir = 'cloudflare/migrations';
const target = '0041_template_set_ai.sql';
const statements = (sql) =>
  sql
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);

let platform, db;
const apply = async (f) =>
  db.batch(statements(await readFile(`${dir}/${f}`, 'utf8')).map((s) => db.prepare(s)));

before(async () => {
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  db = platform.env.DB;
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files.filter((f) => f < target)) await apply(f);
  await seedAppFixtures(db, encryptPii);
  await db.batch([
    db
      .prepare(
        "INSERT INTO ai_jobs(id,venue_id,case_id,job_type,input_ref,status,created_at,updated_at) VALUES ('job-old',?,?,'draft','x','done','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z')",
      )
      .bind(ids.venueA, ids.caseA),
    db
      .prepare(
        "INSERT INTO meeting_sheets(id,case_id,generated_by,ai_draft_job_id,generated_at,created_at) VALUES ('sheet-old',?,?,'job-old','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z')",
      )
      .bind(ids.caseA, ids.plannerA),
  ]);
  await apply(target);
});
after(() => platform?.dispose());

test('既存のAIジョブと準備シートの参照は残り、外部キーも壊れない', async () => {
  const job = await db.prepare("SELECT case_id,status FROM ai_jobs WHERE id='job-old'").first();
  assert.deepEqual({ ...job }, { case_id: ids.caseA, status: 'done' });
  const sheet = await db
    .prepare("SELECT ai_draft_job_id FROM meeting_sheets WHERE id='sheet-old'")
    .first();
  assert.equal(sheet.ai_draft_job_id, 'job-old');
  assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).results.length, 0);
  const indexes = await db.prepare("PRAGMA index_list('ai_jobs')").all();
  assert.ok(
    ['ai_jobs_queue', 'ai_jobs_task'].every((n) => indexes.results.some((i) => i.name === n)),
  );
  const prompt = await db
    .prepare("SELECT COUNT(*) n FROM ai_prompt_templates WHERE job_type='template_set'")
    .first();
  assert.equal(prompt.n, 1);
});

test('案件なしで入れてよいのは template_set だけ', async () => {
  const insert = (type) =>
    db
      .prepare(
        "INSERT INTO ai_jobs(id,venue_id,case_id,job_type,input_ref,created_at,updated_at) VALUES (?,?,NULL,?,'x','t','t')",
      )
      .bind(`job-${type}`, ids.venueA, type)
      .run();
  await insert('template_set');
  await assert.rejects(insert('draft'));
});
