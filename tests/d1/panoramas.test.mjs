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
  completeHallSplat,
  createHallPanorama,
  deleteHallPanorama,
  deleteHallPanoramaPhoto,
  deleteHallSplat,
  hallSplat,
  listHallPanoramas,
  loadCaseTour,
  loadSeatingOverlays,
  panoramaImage,
  putHallPanoramaPhoto,
  saveHallPanoramaLinks,
  setHallPanoramaYaw,
  setHallSplatAlignment,
  startHallSplat,
  updateHallPanorama,
  uploadHallSplatPart,
} from '../../src/lib/d1/panoramas.ts';
import {
  saveSeatingChart,
  saveSeatingLayout,
  setSeatingLayoutOffered,
} from '../../src/lib/d1/seating.ts';
import { hashInvitationToken } from '../../src/lib/services/invitations.ts';
import { PANORAMA_VENUE_MAX_BYTES } from '../../src/lib/panorama.ts';
import {
  SPLAT_MAX_BYTES,
  SPLAT_NOT_SPZ,
  SPLAT_PART_BYTES,
  SPLAT_TOO_LARGE,
} from '../../src/lib/splat.ts';
import {
  hallPanoramaYawSchema,
  hallSplatAlignmentSchema,
  venueHallSchema,
} from '../../src/lib/validation.ts';

let platform, db, files, hallId;
const legacyHall = 'aaaaaaaa-0000-4000-8000-000000000001';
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

/** migration を名前順に流す。from 以上・until 未満の名前だけ */
async function migrate(target, from, until) {
  for (const file of (await readdir('cloudflare/migrations')).sort()) {
    if (file < from || file >= until) continue;
    const sql = await readFile(`cloudflare/migrations/${file}`, 'utf8');
    await target.batch(
      sql
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => target.prepare(s)),
    );
  }
}

before(async () => {
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  db = platform.env.DB;
  files = platform.env.FILES;
  // 0035 の手前まで流し、#414 の形（写真1枚＝地点1つ）の行を入れてから残りを流す
  await migrate(db, '', '0035');
  await seedAppFixtures(db, encryptPii);
  await db.batch([
    db
      .prepare(
        "INSERT INTO venue_halls(id,venue_id,name,hall_shape,width_m,depth_m,takasago_x,takasago_y) VALUES (?,?,'旧ホール','wide',18,12,0.5,0.04)",
      )
      .bind(legacyHall, ids.venueA),
    db
      .prepare(
        "INSERT INTO hall_panoramas(id,hall_id,object_key,size_bytes,x,y,height_m,yaw_offset,captured_at,sort_order,active) VALUES ('p1',?,'halls/h/p1.webp',100,0.2,0.3,1.2,0.5,'2026-11-30',1,1),('p2',?,'halls/h/p2.webp',200,0.6,0.7,1.5,0,NULL,2,0)",
      )
      .bind(legacyHall, legacyHall),
    db.prepare("INSERT INTO hall_panorama_links(from_id,to_id) VALUES ('p1','p2')"),
  ]);
  await migrate(db, '0035', '~');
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

test('0035 は #414 の写真1枚＝地点1つを、地点と照明の写真に分けて移す', async () => {
  const { results: points } = await db
    .prepare(
      'SELECT id,hall_id,x,y,height_m,yaw_offset,captured_at,sort_order,active FROM hall_panoramas WHERE hall_id=? ORDER BY id',
    )
    .bind(legacyHall)
    .all();
  assert.deepEqual(
    points.map((p) => Object.values(p)),
    [
      ['p1', legacyHall, 0.2, 0.3, 1.2, 0.5, '2026-11-30', 1, 1],
      ['p2', legacyHall, 0.6, 0.7, 1.5, 0, null, 2, 0],
    ],
  );
  const { results: photos } = await db
    .prepare(
      "SELECT panorama_id,variant,object_key,size_bytes FROM hall_panorama_photos WHERE panorama_id IN ('p1','p2') ORDER BY panorama_id",
    )
    .all();
  assert.deepEqual(
    photos.map((p) => Object.values(p)),
    [
      ['p1', 'normal', 'halls/h/p1.webp', 100],
      ['p2', 'normal', 'halls/h/p2.webp', 200],
    ],
  );
  const { results: links } = await db
    .prepare("SELECT from_id,to_id FROM hall_panorama_links WHERE from_id='p1'")
    .all();
  assert.deepEqual(links, [{ from_id: 'p1', to_id: 'p2' }]);
  // 会場を消すと地点・写真・つながりも消える（外部キーが新しい表を指している）
  await db.prepare('DELETE FROM venue_halls WHERE id=?').bind(legacyHall).run();
  for (const table of ['hall_panoramas', 'hall_panorama_photos', 'hall_panorama_links'])
    assert.equal((await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n, 0, table);
});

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
  assert.equal(a.imageUrl, `/api/halls/${hallId}/panoramas/${a.id}/image?variant=normal`);
  assert.deepEqual(
    a.photos.map((f) => [f.variant, f.sizeBytes]),
    [['normal', 100]],
  );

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
  await db.batch([
    db.prepare("INSERT INTO hall_panoramas(id,hall_id,x,y) VALUES ('big',?,0.1,0.1)").bind(hallId),
    db
      .prepare(
        "INSERT INTO hall_panorama_photos(panorama_id,variant,object_key,size_bytes) VALUES ('big','normal','halls/big.webp',?)",
      )
      .bind(PANORAMA_VENUE_MAX_BYTES - before - 50),
  ]);
  await code(
    createHallPanorama(db, files, plannerA, ids.venueA, hallId, photo(51)),
    'UNPROCESSABLE',
  );
  // 入らなかった写真は R2 にも残さない
  assert.equal((await files.list({ prefix: `halls/${hallId}/` })).objects.length, 3);
  const p = await createHallPanorama(db, files, plannerA, ids.venueA, hallId, photo(50));
  // 差し替えは前の写真の大きさを引いて見る（50 → 50 は入り、51 は入らない）
  await putHallPanoramaPhoto(db, files, plannerA, ids.venueA, hallId, p.id, 'normal', photo(50));
  await code(
    putHallPanoramaPhoto(db, files, plannerA, ids.venueA, hallId, p.id, 'normal', photo(51)),
    'UNPROCESSABLE',
  );
  await code(
    putHallPanoramaPhoto(db, files, plannerA, ids.venueA, hallId, p.id, 'dark', photo(1)),
    'UNPROCESSABLE',
  );
  await deleteHallPanorama(db, files, plannerA, ids.venueA, hallId, p.id);
  await db.prepare("DELETE FROM hall_panoramas WHERE id='big'").run();
  assert.equal((await files.list({ prefix: `halls/${hallId}/` })).objects.length, 3);
});

test('地点に照明ごとの写真を登録・差し替え・削除でき、地点の向きとつながりは変わらない', async () => {
  const [a] = (await listHallPanoramas(db, plannerA, ids.venueA, hallId)).panoramas;
  await db.prepare('UPDATE hall_panoramas SET yaw_offset=1.25 WHERE id=?').bind(a.id).run();
  const linksBefore = (await listHallPanoramas(db, plannerA, ids.venueA, hallId)).links;

  // 足した照明は PANORAMA_VARIANTS の順に並び、写真は地点の下に別の名前で置く
  const withDark = await putHallPanoramaPhoto(
    db,
    files,
    adminA,
    ids.venueA,
    hallId,
    a.id,
    'dark',
    photo(30),
  );
  const added = await putHallPanoramaPhoto(
    db,
    files,
    plannerA,
    ids.venueA,
    hallId,
    a.id,
    'reception',
    photo(40),
  );
  assert.deepEqual(
    added.photos.map((f) => [f.variant, f.sizeBytes]),
    [
      ['normal', 100],
      ['reception', 40],
      ['dark', 30],
    ],
  );
  assert.equal(withDark.imageUrl, added.imageUrl, '最初に見せるのは通常照明');
  assert.equal(added.yawOffset, 1.25);

  // 差し替えると前の写真は R2 から消え、大きさも新しい写真のものになる
  const keyOf = (variant) =>
    db
      .prepare('SELECT object_key FROM hall_panorama_photos WHERE panorama_id=? AND variant=?')
      .bind(a.id, variant)
      .first()
      .then((r) => r.object_key);
  const oldKey = await keyOf('reception');
  const replaced = await putHallPanoramaPhoto(
    db,
    files,
    plannerA,
    ids.venueA,
    hallId,
    a.id,
    'reception',
    photo(45),
  );
  assert.equal(replaced.photos.find((f) => f.variant === 'reception').sizeBytes, 45);
  assert.equal(await files.get(oldKey), null);
  assert.equal((await (await files.get(await keyOf('reception'))).arrayBuffer()).byteLength, 45);

  // 照明ごとに配信する
  const image = await panoramaImage(db, files, plannerA, hallId, a.id, 'dark');
  assert.equal((await image.arrayBuffer()).byteLength, 30);

  // 1枚消せるが、最後の1枚は消せない
  const darkKey = await keyOf('dark');
  const afterDelete = await deleteHallPanoramaPhoto(
    db,
    files,
    plannerA,
    ids.venueA,
    hallId,
    a.id,
    'dark',
  );
  assert.deepEqual(
    afterDelete.photos.map((f) => f.variant),
    ['normal', 'reception'],
  );
  assert.equal(await files.get(darkKey), null);
  await code(
    deleteHallPanoramaPhoto(db, files, plannerA, ids.venueA, hallId, a.id, 'dark'),
    'NOT_FOUND',
  );
  const [b] = (await listHallPanoramas(db, plannerA, ids.venueA, hallId)).panoramas.slice(1);
  await code(
    deleteHallPanoramaPhoto(db, files, plannerA, ids.venueA, hallId, b.id, 'normal'),
    'UNPROCESSABLE',
  );

  // 他の式場・新郎新婦は登録も削除もできない
  await code(
    putHallPanoramaPhoto(db, files, plannerB, ids.venueA, hallId, a.id, 'dark', photo(1)),
    'FORBIDDEN',
  );
  await code(
    putHallPanoramaPhoto(db, files, coupleA, ids.venueA, hallId, a.id, 'dark', photo(1)),
    'FORBIDDEN',
  );
  await code(
    deleteHallPanoramaPhoto(db, files, plannerB, ids.venueA, hallId, a.id, 'reception'),
    'FORBIDDEN',
  );
  // 別の会場の地点には足せない
  await code(
    putHallPanoramaPhoto(db, files, plannerA, ids.venueA, hallId, 'big', 'dark', photo(1)),
    'NOT_FOUND',
  );

  const list = await listHallPanoramas(db, plannerA, ids.venueA, hallId);
  assert.deepEqual(list.links, linksBefore);
  assert.equal(list.panoramas[0].yawOffset, 1.25);
});

test('写真を見られるのは式場のスタッフと、案件の会場がこの会場の新郎新婦だけ', async () => {
  const [a, b, c] = (await listHallPanoramas(db, plannerA, ids.venueA, hallId)).panoramas;
  const status = (user, id = a.id, variant = 'normal') =>
    panoramaImage(db, files, user, hallId, id, variant).then(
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
  const response = await panoramaImage(db, files, coupleA, hallId, a.id, 'normal');
  assert.equal(response.headers.get('content-type'), 'image/webp');
  assert.equal((await response.arrayBuffer()).byteLength, 100);

  // 見せない地点は新郎新婦には出さず、つながりからも外す
  await updateHallPanorama(db, plannerA, ids.venueA, hallId, c.id, point({ active: false }));
  assert.equal(await status(coupleA, c.id), 'NOT_FOUND');
  // 照明の写真も地点ごと見せる・見せないが決まる。無い照明は見つからない
  assert.equal(await status(coupleA, a.id, 'reception'), 200);
  assert.equal(await status(coupleA, b.id, 'reception'), 'NOT_FOUND');
  assert.equal(await status(plannerA, c.id), 200);
  const tour = await loadCaseTour(db, coupleA, ids.caseA);
  assert.deepEqual(
    tour.panoramas.map((p) => [p.id, p.photos.map((f) => f.variant)]),
    [
      [a.id, ['normal', 'reception']],
      [b.id, ['normal']],
    ],
  );
  assert.equal(tour.links.length, 1);
  assert.equal(tour.hall.name, 'ガーデンルーム');
});

test('地点を消すと R2 の全照明の写真とつながりも消える', async () => {
  const [a] = (await listHallPanoramas(db, plannerA, ids.venueA, hallId)).panoramas;
  await deleteHallPanorama(db, files, adminA, ids.venueA, hallId, a.id);
  assert.equal(await files.get(`halls/${hallId}/${a.id}.webp`), null);
  assert.deepEqual(
    (await files.list({ prefix: `halls/${hallId}/${a.id}` })).objects,
    [],
    '披露宴照明の写真も消える',
  );
  assert.equal(
    (
      await db
        .prepare('SELECT COUNT(*) AS n FROM hall_panorama_photos WHERE panorama_id=?')
        .bind(a.id)
        .first()
    ).n,
    0,
  );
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

test('会場の3D（SPZ）を分けて送って登録・差し替え・削除でき、形式と権限を確かめる（#964）', async () => {
  const spz = new Uint8Array(await readFile('demo/venue-360/venue.spz'));
  const send = async (user, bytes) => {
    const target = await startHallSplat(db, files, user, ids.venueA, hallId);
    const parts = [];
    for (let at = 0; at < bytes.length; at += SPLAT_PART_BYTES)
      parts.push(
        await uploadHallSplatPart(
          db,
          files,
          user,
          ids.venueA,
          hallId,
          { ...target, partNumber: parts.length + 1 },
          bytes.slice(at, at + SPLAT_PART_BYTES),
        ),
      );
    return { ...target, parts };
  };
  const complete = (user, input) => completeHallSplat(db, files, user, ids.venueA, hallId, input);
  const splatFiles = async () =>
    (await files.list({ prefix: `halls/${hallId}/splat-` })).objects.map((o) => o.key);
  const used = async () => (await listHallPanoramas(db, plannerA, ids.venueA, hallId)).usedBytes;
  const photoBytes = await used();

  const saved = await complete(plannerA, await send(plannerA, spz));
  assert.deepEqual(saved.splat, {
    url: `/api/halls/${hallId}/splat`,
    sizeBytes: spz.length,
    alignment: null,
  });
  const body = await (await hallSplat(db, files, plannerA, hallId)).arrayBuffer();
  assert.deepEqual(Buffer.compare(Buffer.from(body), Buffer.from(spz)), 0);
  assert.equal(await used(), photoBytes + spz.length);
  const [firstKey] = await splatFiles();

  // 会場図に合わせた位置は新郎新婦の画面にも渡り、差し替えると消える（#965）
  const alignment = { flip: true, yaw: 1.2, scale: 0.5, x: 3, y: -0.2, z: 4 };
  await setHallSplatAlignment(db, plannerA, ids.venueA, hallId, alignment);
  assert.deepEqual((await loadCaseTour(db, coupleA, ids.caseA)).hall.splat.alignment, alignment);
  assert.equal(hallSplatAlignmentSchema.safeParse(alignment).success, true);
  assert.equal(hallSplatAlignmentSchema.safeParse({ ...alignment, scale: 0 }).success, false);

  // 差し替えると前のファイルは残らない
  const replaced = await complete(adminA, await send(adminA, spz));
  assert.equal(replaced.splat.alignment, null);
  const keys = await splatFiles();
  assert.equal(keys.length, 1);
  assert.notEqual(keys[0], firstKey);
  assert.equal(await used(), photoBytes + spz.length);

  // SPZ でない・上限を超える・送り終えていないものは断り、今の3Dはそのまま
  const refused = (promise, reason) =>
    assert.rejects(promise, (e) => e.status === 400 && e.details[0].reason === reason);
  await refused(complete(plannerA, await send(plannerA, photo(2000))), SPLAT_NOT_SPZ);
  const large = new Uint8Array(SPLAT_MAX_BYTES + 1);
  large.set(spz);
  await refused(complete(plannerA, await send(plannerA, large)), SPLAT_TOO_LARGE);
  const target = await startHallSplat(db, files, plannerA, ids.venueA, hallId);
  await code(
    complete(plannerA, { ...target, parts: [{ partNumber: 1, etag: 'x' }] }),
    'UNPROCESSABLE',
  );
  assert.deepEqual(await splatFiles(), keys);

  // ほかの式場・新郎新婦・停止中の人は始める・送る・確定する・消すのどれもできない
  const ready = await send(plannerA, spz);
  for (const user of [plannerB, coupleA, suspended]) {
    await code(startHallSplat(db, files, user, ids.venueA, hallId), 'FORBIDDEN');
    await code(
      uploadHallSplatPart(
        db,
        files,
        user,
        ids.venueA,
        hallId,
        { ...ready, partNumber: 1 },
        photo(10),
      ),
      'FORBIDDEN',
    );
    await code(complete(user, ready), 'FORBIDDEN');
    await code(deleteHallSplat(db, files, user, ids.venueA, hallId), 'FORBIDDEN');
    await code(setHallSplatAlignment(db, user, ids.venueA, hallId, alignment), 'FORBIDDEN');
  }
  await code(startHallSplat(db, files, plannerB, ids.venueB, hallId), 'NOT_FOUND');
  assert.deepEqual(await splatFiles(), keys);

  await deleteHallSplat(db, files, plannerA, ids.venueA, hallId);
  assert.deepEqual(await splatFiles(), []);
  assert.equal(await used(), photoBytes);
  await code(hallSplat(db, files, plannerA, hallId), 'NOT_FOUND');
  await code(deleteHallSplat(db, files, plannerA, ids.venueA, hallId), 'NOT_FOUND');
  await code(setHallSplatAlignment(db, plannerA, ids.venueA, hallId, alignment), 'NOT_FOUND');
});
