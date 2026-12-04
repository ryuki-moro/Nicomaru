// 会場の360度写真と地点間のつながり（#414）、向きの補正と席次の重ね表示（#415）。
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { ids, seedAppFixtures } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import {
  reissueGuestForm,
  reviewGuest,
  submitGuestResponse,
  loadGuestBook,
} from '../../src/lib/d1/guests.ts';
import { createVenueHall } from '../../src/lib/d1/halls.ts';
import {
  createHallPanorama,
  deleteHallPanorama,
  listHallPanoramas,
  loadCaseTour,
  loadSeatingOverlays,
  panoramaImage,
  saveHallPanoramaLinks,
  setHallPanoramaYaw,
  updateHallPanorama,
} from '../../src/lib/d1/panoramas.ts';
import {
  saveSeatingChart,
  saveSeatingLayout,
  setSeatingLayoutOffered,
} from '../../src/lib/d1/seating.ts';
import { hashInvitationToken } from '../../src/lib/services/invitations.ts';
import { PANORAMA_VENUE_MAX_BYTES } from '../../src/lib/panorama.ts';
import { hallPanoramaYawSchema, venueHallSchema } from '../../src/lib/validation.ts';

let platform, db, files, hallId;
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
const plannerB = actor('planner', ids.plannerB, ids.venueB);
const coupleA = actor('couple', ids.coupleA);
const suspended = actor('planner', ids.suspended);
const photo = (n) => new Uint8Array(n).fill(7);
const point = (extra = {}) => ({
  x: 0.5,
  y: 0.5,
  heightM: 1.5,
  capturedAt: null,
  active: true,
  ...extra,
});
const code = (promise, expected) => assert.rejects(promise, (e) => e.code === expected);

before(async () => {
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  db = platform.env.DB;
  files = platform.env.FILES;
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
  hallId = (
    await createVenueHall(
      db,
      adminA,
      ids.venueA,
      venueHallSchema.parse({
        name: 'ガーデンルーム',
        hallShape: 'tall',
        widthM: 10,
        depthM: 16,
        takasagoX: 0.5,
        takasagoY: 0.05,
        active: true,
      }),
    )
  ).id;
});

after(async () => platform?.dispose());

test('式場のスタッフが写真を登録し、地点とつながりを設定できる', async () => {
  const a = await createHallPanorama(db, files, plannerA, ids.venueA, hallId, photo(100));
  const b = await createHallPanorama(db, files, adminA, ids.venueA, hallId, photo(200));
  const c = await createHallPanorama(db, files, system, ids.venueA, hallId, photo(300));
  // 写真は storage_files と別に halls/{hall_id}/{id}.webp へ置く
  const object = await files.get(`halls/${hallId}/${a.id}.webp`);
  assert.equal((await object.arrayBuffer()).byteLength, 100);
  assert.equal(
    (await db.prepare('SELECT COUNT(*) AS n FROM storage_files').first()).n,
    0,
    'storage_files には入れない',
  );
  assert.equal(a.imageUrl, `/api/halls/${hallId}/panoramas/${a.id}/image`);

  const moved = await updateHallPanorama(
    db,
    plannerA,
    ids.venueA,
    hallId,
    b.id,
    point({ x: 0.2, y: 0.8, heightM: 1.2, capturedAt: '2026-11-30' }),
  );
  assert.deepEqual(
    [moved.x, moved.y, moved.heightM, moved.capturedAt],
    [0.2, 0.8, 1.2, '2026-11-30'],
  );

  // 向きは揃えて保存し、同じ組は1つにまとめる
  const saved = await saveHallPanoramaLinks(db, plannerA, ids.venueA, hallId, [
    [b.id, a.id],
    [a.id, b.id],
    [b.id, c.id],
  ]);
  assert.equal(saved.length, 2);
  for (const [from, to] of saved) assert.ok(from < to);

  const list = await listHallPanoramas(db, plannerA, ids.venueA, hallId);
  assert.deepEqual(
    list.panoramas.map((p) => p.id),
    [a.id, b.id, c.id],
  );
  assert.equal(list.usedBytes, 600);
  assert.equal(list.hall.widthM, 10);
});

test('他の式場・新郎新婦・停止中の人は登録や変更ができない', async () => {
  await code(createHallPanorama(db, files, plannerB, ids.venueA, hallId, photo(10)), 'FORBIDDEN');
  await code(createHallPanorama(db, files, coupleA, ids.venueA, hallId, photo(10)), 'FORBIDDEN');
  await code(createHallPanorama(db, files, suspended, ids.venueA, hallId, photo(10)), 'FORBIDDEN');
  // 会場と式場の組み合わせが違えば見つからない
  await code(createHallPanorama(db, files, plannerB, ids.venueB, hallId, photo(10)), 'NOT_FOUND');
  const [first] = (await listHallPanoramas(db, plannerA, ids.venueA, hallId)).panoramas;
  await code(updateHallPanorama(db, plannerB, ids.venueA, hallId, first.id, point()), 'FORBIDDEN');
  await code(listHallPanoramas(db, coupleA, ids.venueA, hallId), 'FORBIDDEN');
  // 別の会場の地点とはつなげない
  const other = (
    await createVenueHall(
      db,
      adminA,
      ids.venueA,
      venueHallSchema.parse({
        name: '別ホール',
        hallShape: 'wide',
        widthM: 18,
        depthM: 12,
        takasagoX: 0.5,
        takasagoY: 0.04,
        active: true,
      }),
    )
  ).id;
  const foreign = await createHallPanorama(db, files, plannerA, ids.venueA, other, photo(10));
  await code(
    saveHallPanoramaLinks(db, plannerA, ids.venueA, hallId, [[first.id, foreign.id]]),
    'UNPROCESSABLE',
  );
});

test('式場ごとの容量の上限を超える写真は登録しない', async () => {
  const before = (await listHallPanoramas(db, plannerA, ids.venueA, hallId)).usedBytes;
  // 上限まで残り 50 バイトの状態にする
  await db
    .prepare(
      "INSERT INTO hall_panoramas(id,hall_id,object_key,size_bytes,x,y) VALUES ('big',?,'halls/big.webp',?,0.1,0.1)",
    )
    .bind(hallId, PANORAMA_VENUE_MAX_BYTES - before - 50)
    .run();
  await code(
    createHallPanorama(db, files, plannerA, ids.venueA, hallId, photo(51)),
    'UNPROCESSABLE',
  );
  await createHallPanorama(db, files, plannerA, ids.venueA, hallId, photo(50)).then((p) =>
    deleteHallPanorama(db, files, plannerA, ids.venueA, hallId, p.id),
  );
  await db.prepare("DELETE FROM hall_panoramas WHERE id='big'").run();
});

test('写真を見られるのは式場のスタッフと、案件の会場がこの会場の新郎新婦だけ', async () => {
  const [a, b, c] = (await listHallPanoramas(db, plannerA, ids.venueA, hallId)).panoramas;
  const status = (user, id = a.id) =>
    panoramaImage(db, files, user, hallId, id).then(
      (r) => r.status,
      (e) => e.code,
    );
  assert.equal(await status(plannerA), 200);
  assert.equal(await status(system), 200);
  assert.equal(await status(plannerB), 'NOT_FOUND');
  // 案件に会場が無いうちは新郎新婦にも見せない
  assert.equal(await status(coupleA), 'NOT_FOUND');
  assert.equal(await loadCaseTour(db, coupleA, ids.caseA), null);

  await db.prepare('UPDATE wedding_cases SET hall_id=? WHERE id=?').bind(hallId, ids.caseA).run();
  const response = await panoramaImage(db, files, coupleA, hallId, a.id);
  assert.equal(response.headers.get('content-type'), 'image/webp');
  assert.equal((await response.arrayBuffer()).byteLength, 100);

  // 見せない地点は新郎新婦には出さず、つながりからも外す
  await updateHallPanorama(db, plannerA, ids.venueA, hallId, c.id, point({ active: false }));
  assert.equal(await status(coupleA, c.id), 'NOT_FOUND');
  assert.equal(await status(plannerA, c.id), 200);
  const tour = await loadCaseTour(db, coupleA, ids.caseA);
  assert.deepEqual(
    tour.panoramas.map((p) => p.id),
    [a.id, b.id],
  );
  assert.equal(tour.links.length, 1);
  assert.equal(tour.hall.name, 'ガーデンルーム');
});

test('写真を消すと R2 の写真とつながりも消える', async () => {
  const [a] = (await listHallPanoramas(db, plannerA, ids.venueA, hallId)).panoramas;
  await deleteHallPanorama(db, files, adminA, ids.venueA, hallId, a.id);
  assert.equal(await files.get(`halls/${hallId}/${a.id}.webp`), null);
  const list = await listHallPanoramas(db, plannerA, ids.venueA, hallId);
  assert.ok(list.links.every((l) => !l.includes(a.id)));
  await code(deleteHallPanorama(db, files, adminA, ids.venueA, hallId, a.id), 'NOT_FOUND');
});

test('向きのずれは式場のスタッフだけが保存でき、範囲外の値は断る（#415）', async () => {
  const [a] = (await listHallPanoramas(db, plannerA, ids.venueA, hallId)).panoramas;
  const saved = await setHallPanoramaYaw(db, plannerA, ids.venueA, hallId, a.id, -0.5);
  assert.equal(saved.yawOffset, -0.5);
  assert.equal((await loadCaseTour(db, coupleA, ids.caseA)).panoramas[0].yawOffset, -0.5);
  await code(setHallPanoramaYaw(db, plannerB, ids.venueA, hallId, a.id, 0), 'FORBIDDEN');
  await code(setHallPanoramaYaw(db, coupleA, ids.venueA, hallId, a.id, 0), 'FORBIDDEN');
  await code(setHallPanoramaYaw(db, plannerA, ids.venueA, hallId, 'none', 0), 'NOT_FOUND');
  // 位置などを変えても向きは残る
  await updateHallPanorama(db, plannerA, ids.venueA, hallId, a.id, point());
  assert.equal(
    (await listHallPanoramas(db, plannerA, ids.venueA, hallId)).panoramas[0].yawOffset,
    -0.5,
  );
  assert.equal(hallPanoramaYawSchema.safeParse({ yawOffset: 4 }).success, false);
  assert.equal(hallPanoramaYawSchema.safeParse({ yawOffset: Math.PI }).success, true);
});

test('写真に重ねる卓は席次と同じ範囲で読み、ゲスト名は席次の配置パターンにだけ入る（#415）', async () => {
  const token = await reissueGuestForm(db, coupleA, ids.caseA);
  const guest = (fullName) => ({
    fullName,
    kana: 'ふりがな',
    ageCategory: 'adult',
    gender: 'female',
    allergyNote: '',
    assistanceNeeds: [],
    assistanceNote: '',
  });
  await submitGuestResponse(db, hashInvitationToken(token), {
    attending: true,
    guestSide: 'bride',
    relationship: 'friend',
    guests: [guest('確認済みの友人'), guest('未確認の友人')],
  });
  const people = (await loadGuestBook(db, coupleA, ids.caseA)).responses.flatMap((r) => r.people);
  const checked = people.find((p) => p.fullName === '確認済みの友人');
  const unchecked = people.find((p) => p.fullName === '未確認の友人');
  await reviewGuest(db, coupleA, ids.caseA, checked.id, { checked: true });

  const table = (name, x) => ({ name, capacity: 8, shape: 'round', x, y: 0.5, allowedTags: [] });
  const offered = await saveSeatingLayout(db, plannerA, ids.caseA, null, {
    name: '送った配置',
    hallShape: 'tall',
    tables: [table('1卓', 0.3), table('2卓', 0.7)],
  });
  const hidden = await saveSeatingLayout(db, plannerA, ids.caseA, null, {
    name: '送っていない配置',
    hallShape: 'tall',
    tables: [table('A卓', 0.5)],
  });
  await setSeatingLayoutOffered(db, plannerA, offered, true);
  const before = await loadSeatingOverlays(db, plannerA, ids.caseA);
  assert.equal(before.chartLayoutId, null);
  assert.ok(before.overlays.every((o) => o.tables.every((t) => t.guests.length === 0)));

  const [first] = before.overlays.find((o) => o.id === offered).tables;
  await saveSeatingChart(db, coupleA, ids.caseA, {
    layoutId: offered,
    version: 0,
    assignments: [{ guestId: checked.id, tableId: first.id }],
  });
  // 確認済みでなくなった人の名前は出さない
  await db
    .prepare(
      'INSERT INTO seating_assignments(guest_id,case_id,table_id,seat_order,created_at) VALUES (?,?,?,?,?)',
    )
    .bind(unchecked.id, ids.caseA, first.id, 1, new Date().toISOString())
    .run();

  const staff = await loadSeatingOverlays(db, plannerA, ids.caseA);
  assert.equal(staff.chartLayoutId, offered);
  assert.deepEqual(
    staff.overlays.map((o) => o.id),
    [offered, hidden],
  );
  const chartLayout = staff.overlays.find((o) => o.id === offered);
  assert.deepEqual(chartLayout.tables[0], {
    id: first.id,
    name: '1卓',
    x: 0.3,
    y: 0.5,
    guests: ['確認済みの友人'],
  });
  assert.deepEqual(chartLayout.tables[1].guests, []);

  // 新郎新婦には送られた配置パターンだけ。ほかの案件・式場の人は読めない
  const couple = await loadSeatingOverlays(db, coupleA, ids.caseA);
  assert.deepEqual(
    couple.overlays.map((o) => o.id),
    [offered],
  );
  await code(loadSeatingOverlays(db, plannerB, ids.caseA), 'NOT_FOUND');
});
