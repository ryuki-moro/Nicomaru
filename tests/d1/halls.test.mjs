// 会場（ホール）の実寸と案件の会場（#412）。
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { ids, seedAppFixtures } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import { patchCase } from '../../src/lib/d1/cases.ts';
import {
  createVenueHall,
  listVenueHalls,
  loadCaseHallSize,
  updateVenueHall,
} from '../../src/lib/d1/halls.ts';
import { venueHallSchema } from '../../src/lib/validation.ts';

let platform, db;
const actor = (role, id, venueId = ids.venueA) => ({
  id,
  role,
  venueId,
  authUserId: id,
  displayName: '検証',
  email: 'test@example.test',
});
const system = actor('system_admin', ids.system, null);
const adminA = actor('admin', ids.adminA);
const plannerA = actor('planner', ids.plannerA);
const plannerA2 = actor('planner', ids.plannerA2);
const plannerB = actor('planner', ids.plannerB, ids.venueB);
const coupleA = actor('couple', ids.coupleA);
const suspended = actor('planner', ids.suspended);

const hall = (extra = {}) =>
  venueHallSchema.parse({
    name: 'グランドホール',
    hallShape: 'wide',
    widthM: 18,
    depthM: 12,
    takasagoX: 0.5,
    takasagoY: 0.04,
    active: true,
    ...extra,
  });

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
});

after(async () => platform?.dispose());

test('system_admin と、その式場の admin・planner が会場を登録・変更できる', async () => {
  const byAdmin = await createVenueHall(db, adminA, ids.venueA, hall());
  assert.equal(byAdmin.name, 'グランドホール');
  assert.equal(byAdmin.active, true);
  const byPlanner = await createVenueHall(
    db,
    plannerA2,
    ids.venueA,
    hall({ name: 'ガーデンルーム', hallShape: 'tall', widthM: 10, depthM: 16 }),
  );
  await createVenueHall(db, system, ids.venueB, hall({ name: 'B式場のホール' }));

  const updated = await updateVenueHall(
    db,
    plannerA,
    ids.venueA,
    byPlanner.id,
    hall({ name: 'ガーデンルーム', hallShape: 'tall', widthM: 9.5, depthM: 16, takasagoY: 0.1 }),
  );
  assert.equal(updated.widthM, 9.5);
  assert.equal(updated.takasagoY, 0.1);

  const { venue, halls } = await listVenueHalls(db, plannerA, ids.venueA);
  assert.equal(venue.id, ids.venueA);
  assert.deepEqual(
    halls.map((h) => h.name),
    ['ガーデンルーム', 'グランドホール'],
  );
});

test('他の式場の職員・新郎新婦・停止中の職員は会場を扱えない', async () => {
  for (const who of [plannerB, coupleA, suspended])
    await assert.rejects(createVenueHall(db, who, ids.venueA, hall({ name: '不正' })), {
      code: 'FORBIDDEN',
    });
  await assert.rejects(listVenueHalls(db, plannerB, ids.venueA), { code: 'FORBIDDEN' });
  const [target] = (await listVenueHalls(db, adminA, ids.venueA)).halls;
  await assert.rejects(updateVenueHall(db, plannerB, ids.venueA, target.id, hall()), {
    code: 'FORBIDDEN',
  });
  // 式場を付け替えても他の式場の会場は変えられない
  await assert.rejects(updateVenueHall(db, plannerB, ids.venueB, target.id, hall()), {
    code: 'NOT_FOUND',
  });
  await assert.rejects(
    createVenueHall(db, system, '00000000-0000-4000-8000-000000000000', hall()),
    { code: 'NOT_FOUND' },
  );
  const { halls } = await listVenueHalls(db, adminA, ids.venueA);
  assert.ok(!halls.some((h) => h.name === '不正'));
});

test('入力は実寸の範囲と割合の範囲を守る', () => {
  for (const bad of [
    { widthM: 0 },
    { depthM: 201 },
    { takasagoX: 1.2 },
    { takasagoY: -0.1 },
    { widthM: null },
    { name: ' ' },
    { hallShape: 'round' },
  ])
    assert.equal(venueHallSchema.safeParse({ ...hall(), ...bad }).success, false, bad);
});

test('案件の会場は同じ式場の利用中の会場だけ選べ、席次の会場図に実寸が出る', async () => {
  const { halls } = await listVenueHalls(db, adminA, ids.venueA);
  const grand = halls.find((h) => h.name === 'グランドホール');
  const garden = halls.find((h) => h.name === 'ガーデンルーム');
  const [hallB] = (await listVenueHalls(db, system, ids.venueB)).halls;

  assert.equal(await loadCaseHallSize(db, coupleA, ids.caseA), null);
  await assert.rejects(patchCase(db, plannerA, ids.caseA, { hallId: hallB.id }), {
    code: 'VALIDATION_ERROR',
  });
  await assert.rejects(patchCase(db, coupleA, ids.caseA, { hallId: grand.id }), {
    code: 'FORBIDDEN',
  });
  // 担当でないプランナーは案件に触れられない
  await assert.rejects(patchCase(db, plannerA2, ids.caseA, { hallId: grand.id }), {
    code: 'NOT_FOUND',
  });

  await patchCase(db, plannerA, ids.caseA, { hallId: garden.id });
  assert.deepEqual(await loadCaseHallSize(db, coupleA, ids.caseA), {
    hallShape: 'tall',
    widthM: 9.5,
    depthM: 16,
    takasagoX: 0.5,
    takasagoY: 0.1,
  });
  assert.equal(await loadCaseHallSize(db, plannerB, ids.caseA), null);

  await updateVenueHall(db, adminA, ids.venueA, grand.id, hall({ active: false }));
  await assert.rejects(patchCase(db, adminA, ids.caseA, { hallId: grand.id }), {
    code: 'VALIDATION_ERROR',
  });

  await patchCase(db, adminA, ids.caseA, { hallId: null });
  assert.equal(await loadCaseHallSize(db, coupleA, ids.caseA), null);
});
