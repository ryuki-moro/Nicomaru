/**
 * 会場の360度写真と地点間のつながり（#414、hall_panoramas・hall_panorama_links）の D1 版。
 *
 *   - 登録・変更・削除: system_admin と、その式場の admin・planner（halls.ts と同じ canManage）
 *   - 閲覧: 上の人に加え、会場（wedding_cases.hall_id）がその会場の案件の新郎新婦
 *   - 写真は R2（FILES）の halls/{hall_id}/{panorama_id}.webp。storage_files とは別枠で、
 *     容量は式場ごとの size_bytes の合計で上限を見る
 */
import type { AppUser } from '@/lib/auth/session';
import { notFound, unprocessable } from '@/lib/errors';
import {
  PANORAMA_HEIGHT_DEFAULT,
  PANORAMA_VENUE_MAX_BYTES,
  linkKey,
  type PanoramaLink,
} from '@/lib/panorama';
import type { HallSize } from '@/lib/seating/layout';
import type { hallPanoramaSchema } from '@/lib/validation';
import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import type { z } from 'zod';
import { audit } from './admin';
import { scope } from './cases';
import { canManage, listVenueHalls } from './halls';

type Actor = Pick<AppUser, 'id'>;
type PanoramaInput = z.infer<typeof hallPanoramaSchema>;

export interface HallPanorama {
  id: string;
  x: number;
  y: number;
  heightM: number;
  yawOffset: number;
  capturedAt: string | null;
  active: boolean;
  sizeBytes: number;
  imageUrl: string;
}

export interface PanoramaHall extends HallSize {
  id: string;
  name: string;
}

/** ビューアに渡すもの。地点は利用中・通常照明だけ */
export interface PanoramaTourData {
  hall: PanoramaHall;
  panoramas: HallPanorama[];
  links: PanoramaLink[];
}

interface PanoramaRow {
  id: string;
  hall_id: string;
  x: number;
  y: number;
  height_m: number;
  yaw_offset: number;
  captured_at: string | null;
  active: number;
  size_bytes: number;
}

const COLUMNS =
  'p.id,p.hall_id,p.x,p.y,p.height_m,p.yaw_offset,p.captured_at,p.active,p.size_bytes';
const HALL_COLUMNS = 'h.id,h.name,h.hall_shape,h.width_m,h.depth_m,h.takasago_x,h.takasago_y';

export const panoramaImageUrl = (hallId: string, id: string) =>
  `/api/halls/${hallId}/panoramas/${id}/image`;

const toPanorama = (row: PanoramaRow): HallPanorama => ({
  id: row.id,
  x: row.x,
  y: row.y,
  heightM: row.height_m,
  yawOffset: row.yaw_offset,
  capturedAt: row.captured_at,
  active: Boolean(row.active),
  sizeBytes: row.size_bytes,
  imageUrl: panoramaImageUrl(row.hall_id, row.id),
});

const toHall = (row: {
  id: string;
  name: string;
  hall_shape: HallSize['hallShape'];
  width_m: number;
  depth_m: number;
  takasago_x: number;
  takasago_y: number;
}): PanoramaHall => ({
  id: row.id,
  name: row.name,
  hallShape: row.hall_shape,
  widthM: row.width_m,
  depthM: row.depth_m,
  takasagoX: row.takasago_x,
  takasagoY: row.takasago_y,
});

async function linksOf(db: D1Database, hallId: string, activeOnly: boolean) {
  const { results } = await db
    .prepare(
      `SELECT l.from_id,l.to_id FROM hall_panorama_links l
       JOIN hall_panoramas a ON a.id=l.from_id JOIN hall_panoramas b ON b.id=l.to_id
       WHERE a.hall_id=? AND b.hall_id=? ${activeOnly ? "AND a.active=1 AND b.active=1 AND a.variant='normal' AND b.variant='normal'" : ''}
       ORDER BY l.from_id,l.to_id`,
    )
    .bind(hallId, hallId)
    .all<{ from_id: string; to_id: string }>();
  return results.map((r): PanoramaLink => [r.from_id, r.to_id]);
}

/** 扱える会場か。式場が無い・扱えない・会場が無いをそれぞれ 404・403・404 にする */
async function manageableHall(db: D1Database, actor: Actor, venueId: string, hallId: string) {
  await listVenueHalls(db, actor, venueId);
  const row = await db
    .prepare(`SELECT ${HALL_COLUMNS} FROM venue_halls h WHERE h.id=? AND h.venue_id=?`)
    .bind(hallId, venueId)
    .first<Parameters<typeof toHall>[0]>();
  if (!row) throw notFound('会場が見つかりません');
  return toHall(row);
}

/** スタッフの登録画面用。停止中の地点も含め、式場の使用量も返す */
export async function listHallPanoramas(
  db: D1Database,
  actor: Actor,
  venueId: string,
  hallId: string,
) {
  const hall = await manageableHall(db, actor, venueId, hallId);
  const [{ results }, usage, links] = await Promise.all([
    db
      .prepare(
        `SELECT ${COLUMNS} FROM hall_panoramas p WHERE p.hall_id=? AND p.variant='normal' ORDER BY p.sort_order,p.id`,
      )
      .bind(hallId)
      .all<PanoramaRow>(),
    db
      .prepare(
        `SELECT COALESCE(SUM(p.size_bytes),0) AS used FROM hall_panoramas p JOIN venue_halls h ON h.id=p.hall_id WHERE h.venue_id=?`,
      )
      .bind(venueId)
      .first<{ used: number }>(),
    linksOf(db, hallId, false),
  ]);
  return {
    hall,
    panoramas: results.map(toPanorama),
    links,
    usedBytes: usage?.used ?? 0,
  };
}

/**
 * 写真を登録する。D1 で容量を予約してから R2 に置き、置けなければ予約を戻す（files.ts と同じ順）。
 * 位置は会場図の中央に置き、あとで会場図の上で動かす。
 */
export async function createHallPanorama(
  db: D1Database,
  bucket: R2Bucket,
  actor: Actor,
  venueId: string,
  hallId: string,
  bytes: Uint8Array,
): Promise<HallPanorama> {
  await manageableHall(db, actor, venueId, hallId);
  const id = crypto.randomUUID();
  const objectKey = `halls/${hallId}/${id}.webp`;
  const row = await db
    .prepare(
      `INSERT INTO hall_panoramas(id,hall_id,object_key,size_bytes,x,y,height_m,sort_order)
       SELECT ?,h.id,?,?,0.5,0.5,?,
         COALESCE((SELECT MAX(sort_order) FROM hall_panoramas WHERE hall_id=h.id),0)+1
       FROM venue_halls h WHERE h.id=? AND h.venue_id=? AND ${canManage}
         AND COALESCE((SELECT SUM(p.size_bytes) FROM hall_panoramas p JOIN venue_halls v ON v.id=p.hall_id WHERE v.venue_id=h.venue_id),0)+?<=?
       RETURNING id,hall_id,x,y,height_m,yaw_offset,captured_at,active,size_bytes`,
    )
    .bind(
      id,
      objectKey,
      bytes.byteLength,
      PANORAMA_HEIGHT_DEFAULT,
      hallId,
      venueId,
      actor.id,
      venueId,
      bytes.byteLength,
      PANORAMA_VENUE_MAX_BYTES,
    )
    .first<PanoramaRow>();
  if (!row)
    throw unprocessable('式場の写真の容量が上限に達しています。使わない写真を削除してください');
  try {
    await bucket.put(objectKey, bytes, { httpMetadata: { contentType: 'image/webp' } });
  } catch (error) {
    await db.prepare('DELETE FROM hall_panoramas WHERE id=?').bind(id).run();
    throw error;
  }
  await audit(db, actor.id, 'hall_panorama.create', 'hall_panoramas', id, { hallId });
  return toPanorama(row);
}

export async function updateHallPanorama(
  db: D1Database,
  actor: Actor,
  venueId: string,
  hallId: string,
  id: string,
  input: PanoramaInput,
): Promise<HallPanorama> {
  const row = await db
    .prepare(
      `UPDATE hall_panoramas AS p SET x=?,y=?,height_m=?,captured_at=?,active=?,updated_at=CURRENT_TIMESTAMP
       WHERE p.id=? AND p.hall_id=(SELECT h.id FROM venue_halls h WHERE h.id=? AND h.venue_id=?) AND ${canManage}
       RETURNING ${COLUMNS.replaceAll('p.', '')}`,
    )
    .bind(
      input.x,
      input.y,
      input.heightM,
      input.capturedAt,
      Number(input.active),
      id,
      hallId,
      venueId,
      actor.id,
      venueId,
    )
    .first<PanoramaRow>();
  if (!row) {
    await manageableHall(db, actor, venueId, hallId);
    throw notFound('写真が見つかりません');
  }
  await audit(db, actor.id, 'hall_panorama.update', 'hall_panoramas', id, { hallId });
  return toPanorama(row);
}

/** 写真の向きのずれ（yaw_offset）を保存する（#415）。値は yawOffsetFromTap で求めたもの */
export async function setHallPanoramaYaw(
  db: D1Database,
  actor: Actor,
  venueId: string,
  hallId: string,
  id: string,
  yawOffset: number,
): Promise<HallPanorama> {
  const row = await db
    .prepare(
      `UPDATE hall_panoramas AS p SET yaw_offset=?,updated_at=CURRENT_TIMESTAMP
       WHERE p.id=? AND p.hall_id=(SELECT h.id FROM venue_halls h WHERE h.id=? AND h.venue_id=?) AND ${canManage}
       RETURNING ${COLUMNS.replaceAll('p.', '')}`,
    )
    .bind(yawOffset, id, hallId, venueId, actor.id, venueId)
    .first<PanoramaRow>();
  if (!row) {
    await manageableHall(db, actor, venueId, hallId);
    throw notFound('写真が見つかりません');
  }
  await audit(db, actor.id, 'hall_panorama.yaw', 'hall_panoramas', id, { hallId, yawOffset });
  return toPanorama(row);
}

/** 写真を消す。D1 の行（とつながり）を先に消し、R2 は後から消す（失敗しても見えなくなる） */
export async function deleteHallPanorama(
  db: D1Database,
  bucket: R2Bucket,
  actor: Actor,
  venueId: string,
  hallId: string,
  id: string,
) {
  const row = await db
    .prepare(
      `DELETE FROM hall_panoramas AS p
       WHERE p.id=? AND p.hall_id=(SELECT h.id FROM venue_halls h WHERE h.id=? AND h.venue_id=?) AND ${canManage}
       RETURNING object_key`,
    )
    .bind(id, hallId, venueId, actor.id, venueId)
    .first<{ object_key: string }>();
  if (!row) {
    await manageableHall(db, actor, venueId, hallId);
    throw notFound('写真が見つかりません');
  }
  await bucket.delete(row.object_key);
  await audit(db, actor.id, 'hall_panorama.delete', 'hall_panoramas', id, { hallId });
}

/** 会場の地点間のつながりを、送られた組で置き換える。会場に無い地点を含む組は断る */
export async function saveHallPanoramaLinks(
  db: D1Database,
  actor: Actor,
  venueId: string,
  hallId: string,
  links: PanoramaLink[],
): Promise<PanoramaLink[]> {
  await manageableHall(db, actor, venueId, hallId);
  const { results } = await db
    .prepare('SELECT id FROM hall_panoramas WHERE hall_id=?')
    .bind(hallId)
    .all<{ id: string }>();
  const ids = new Set(results.map((r) => r.id));
  const unique = new Map<string, PanoramaLink>();
  for (const [a, b] of links) {
    if (a === b || !ids.has(a) || !ids.has(b))
      throw unprocessable('つなげない地点が含まれています');
    const link = linkKey(a, b);
    unique.set(link.join(':'), link);
  }
  await db.batch([
    db
      .prepare(
        'DELETE FROM hall_panorama_links WHERE from_id IN (SELECT id FROM hall_panoramas WHERE hall_id=?)',
      )
      .bind(hallId),
    ...[...unique.values()].map(([a, b]) =>
      db.prepare('INSERT INTO hall_panorama_links(from_id,to_id) VALUES (?,?)').bind(a, b),
    ),
  ]);
  await audit(db, actor.id, 'hall_panorama.links', 'venue_halls', hallId, {
    count: unique.size,
  });
  return linksOf(db, hallId, false);
}

/** 写真を見られる人。式場のスタッフと、会場がこの会場の案件の新郎新婦。? に actor.id を入れる */
const canView = `EXISTS (SELECT 1 FROM user_profiles a WHERE a.id=? AND a.status='active' AND (
  a.role='system_admin' OR (a.role IN ('admin','planner') AND a.venue_id=h.venue_id)
  OR (a.role='couple' AND a.venue_id=h.venue_id AND EXISTS (
    SELECT 1 FROM wedding_cases c JOIN couple_profiles cp ON cp.case_id=c.id AND cp.user_id=a.id
    WHERE c.hall_id=h.id AND c.venue_id=h.venue_id AND c.archived_at IS NULL))))`;

/** 写真の配信。新郎新婦には利用中の写真だけを出す。見られない写真は有無を明かさず 404 */
export async function panoramaImage(
  db: D1Database,
  bucket: R2Bucket,
  user: Pick<AppUser, 'id' | 'role'>,
  hallId: string,
  id: string,
): Promise<Response> {
  const row = await db
    .prepare(
      `SELECT p.object_key FROM hall_panoramas p JOIN venue_halls h ON h.id=p.hall_id
       WHERE p.id=? AND p.hall_id=? AND (p.active=1 OR ?<>'couple') AND ${canView}`,
    )
    .bind(id, hallId, user.role, user.id)
    .first<{ object_key: string }>();
  if (!row) throw notFound();
  const object = await bucket.get(row.object_key);
  if (!object) throw notFound();
  return new Response(await object.arrayBuffer(), {
    headers: {
      'content-type': 'image/webp',
      'x-content-type-options': 'nosniff',
      // 見せる・見せないや所属が変わったら、すぐ見えなくする（files.ts と同じ）
      'cache-control': 'no-store',
    },
  });
}

/**
 * 案件の会場の360度ビュー。会場が無いか、見られる地点が無ければ null（画面に出さない）。
 * 案件に触れられる人（scope）なら読める。
 */
export async function loadCaseTour(
  db: D1Database,
  user: Actor,
  caseId: string,
): Promise<PanoramaTourData | null> {
  const hallRow = await db
    .prepare(
      `SELECT ${HALL_COLUMNS} FROM wedding_cases c
       JOIN venue_halls h ON h.id=c.hall_id AND h.venue_id=c.venue_id
       WHERE c.id=? AND ${scope}`,
    )
    .bind(caseId, user.id)
    .first<Parameters<typeof toHall>[0]>();
  if (!hallRow) return null;
  const [{ results }, links] = await Promise.all([
    db
      .prepare(
        `SELECT ${COLUMNS} FROM hall_panoramas p WHERE p.hall_id=? AND p.active=1 AND p.variant='normal' ORDER BY p.sort_order,p.id`,
      )
      .bind(hallRow.id)
      .all<PanoramaRow>(),
    linksOf(db, hallRow.id, true),
  ]);
  if (results.length === 0) return null;
  return { hall: toHall(hallRow), panoramas: results.map(toPanorama), links };
}

/** 写真に重ねる卓（#415）。ゲスト名は席次で選ばれた配置パターンの卓にだけ入る */
export interface SeatingOverlayTable {
  id: string;
  name: string;
  x: number;
  y: number;
  guests: string[];
}

export interface SeatingOverlay {
  id: string;
  name: string;
  tables: SeatingOverlayTable[];
}

/**
 * 案件の配置パターンを、写真に重ねる形にする（#415）。席次の画面と同じ関数で読むので、
 * 見える範囲も同じ（新郎新婦は送られた配置パターンだけ、ゲストは確認済みの出席者だけ）。
 */
export async function loadSeatingOverlays(
  db: D1Database,
  user: Actor,
  caseId: string,
): Promise<{ overlays: SeatingOverlay[]; chartLayoutId: string | null }> {
  const [{ loadSeatingChart, loadSeatingLayouts }, { loadGuestBook }, { seatGuestsFromBook }] =
    await Promise.all([import('./seating'), import('./guests'), import('@/lib/seating/guests')]);
  const [layouts, chart, book] = await Promise.all([
    loadSeatingLayouts(db, user, caseId),
    loadSeatingChart(db, user, caseId),
    loadGuestBook(db, user, caseId),
  ]);
  const { info } = seatGuestsFromBook(book);
  return {
    chartLayoutId: chart.layoutId,
    overlays: layouts.map((layout) => ({
      id: layout.id,
      name: layout.name,
      tables: layout.tables.map((t) => ({
        id: t.id,
        name: t.name,
        x: t.x,
        y: t.y,
        guests:
          layout.id === chart.layoutId
            ? (chart.seating[t.id] ?? []).flatMap((id) => (info[id] ? [info[id].name] : []))
            : [],
      })),
    })),
  };
}
