/**
 * 会場の360度写真（#414・#419、hall_panoramas・hall_panorama_photos・hall_panorama_links）の D1 版。
 *
 *   - 地点（hall_panoramas）は位置・高さ・向きのずれ・つながりを持ち、写真は照明（variant）ごとに
 *     hall_panorama_photos に1枚ずつ持つ。地点には写真が必ず1枚以上ある
 *   - 登録・変更・削除: system_admin と、その式場の admin・planner（halls.ts と同じ canManage）
 *   - 閲覧: 上の人に加え、会場（wedding_cases.hall_id）がその会場の案件の新郎新婦
 *   - 写真は R2（FILES）の halls/{hall_id}/ の下。storage_files とは別枠で、
 *     容量は式場ごとの size_bytes の合計（3D再構成も含む）で上限を見る
 */
import type { AppUser } from '@/lib/auth/session';
import { badRequest, notFound, unprocessable } from '@/lib/errors';
import {
  PANORAMA_HEIGHT_DEFAULT,
  PANORAMA_VARIANT_IDS,
  PANORAMA_VENUE_MAX_BYTES,
  linkKey,
  type PanoramaLink,
  type PanoramaVariant,
} from '@/lib/panorama';
import type { HallSize } from '@/lib/seating/layout';
import {
  SPLAT_MAX_BYTES,
  SPLAT_NOT_SPZ,
  SPLAT_TOO_LARGE,
  isSpz,
  type SplatPart,
} from '@/lib/splat';
import type { SplatAlignment } from '@/lib/splatAlign';
import type { hallPanoramaSchema } from '@/lib/validation';
import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import type { z } from 'zod';
import { audit } from './admin';
import { scope } from './cases';
import { canManage, listVenueHalls } from './halls';

type Actor = Pick<AppUser, 'id'>;
type PanoramaInput = z.infer<typeof hallPanoramaSchema>;

export interface PanoramaPhoto {
  variant: PanoramaVariant;
  sizeBytes: number;
  imageUrl: string;
}

export interface HallPanorama {
  id: string;
  x: number;
  y: number;
  heightM: number;
  yawOffset: number;
  capturedAt: string | null;
  active: boolean;
  /** 照明ごとの写真。並びは PANORAMA_VARIANTS の順 */
  photos: PanoramaPhoto[];
  /** 最初に見せる写真（通常照明があれば通常） */
  imageUrl: string;
}

export interface PanoramaHall extends HallSize {
  id: string;
  name: string;
  /**
   * 会場の3D再構成（#440）。無ければ null。url は権限を確かめて返す配信 API。
   * alignment は会場図に合わせた置き方（#965）。null なら元の座標のまま置く
   */
  splat: { url: string; sizeBytes: number | null; alignment: SplatAlignment | null } | null;
}

/** ビューアに渡すもの。地点は利用中だけ */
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
}

interface PhotoRow {
  panorama_id: string;
  variant: string;
  size_bytes: number;
}

const COLUMNS = 'p.id,p.hall_id,p.x,p.y,p.height_m,p.yaw_offset,p.captured_at,p.active';
const HALL_COLUMNS =
  'h.id,h.name,h.hall_shape,h.width_m,h.depth_m,h.takasago_x,h.takasago_y,h.splat_object_key,h.splat_size_bytes,h.splat_alignment';
/** 式場の写真と3D再構成の合計（バイト）。? に式場の id を入れる */
const VENUE_USAGE = `(SELECT COALESCE(SUM(v.splat_size_bytes),0)+COALESCE(SUM((SELECT SUM(f.size_bytes)
  FROM hall_panorama_photos f JOIN hall_panoramas q ON q.id=f.panorama_id WHERE q.hall_id=v.id)),0)
  FROM venue_halls v WHERE v.venue_id=?)`;

export const panoramaImageUrl = (hallId: string, id: string, variant: PanoramaVariant) =>
  `/api/halls/${hallId}/panoramas/${id}/image?variant=${variant}`;

export const hallSplatUrl = (hallId: string) => `/api/halls/${hallId}/splat`;

/** 地点の行と、その写真の行（どの地点のものでもよい）から地点を作る。写真の無い地点は出さない */
function toPanoramas(rows: PanoramaRow[], photoRows: PhotoRow[]): HallPanorama[] {
  return rows.flatMap((row) => {
    const photos = photoRows
      .filter((f) => f.panorama_id === row.id)
      .flatMap((f) => {
        const variant = PANORAMA_VARIANT_IDS.find((v) => v === f.variant);
        return variant
          ? [
              {
                variant,
                sizeBytes: f.size_bytes,
                imageUrl: panoramaImageUrl(row.hall_id, row.id, variant),
              },
            ]
          : [];
      })
      .sort(
        (a, b) => PANORAMA_VARIANT_IDS.indexOf(a.variant) - PANORAMA_VARIANT_IDS.indexOf(b.variant),
      );
    if (photos.length === 0) return [];
    return [
      {
        id: row.id,
        x: row.x,
        y: row.y,
        heightM: row.height_m,
        yawOffset: row.yaw_offset,
        capturedAt: row.captured_at,
        active: Boolean(row.active),
        photos,
        imageUrl: photos[0].imageUrl,
      },
    ];
  });
}

async function photosOfHall(db: D1Database, hallId: string) {
  const { results } = await db
    .prepare(
      `SELECT f.panorama_id,f.variant,f.size_bytes FROM hall_panorama_photos f
       JOIN hall_panoramas p ON p.id=f.panorama_id WHERE p.hall_id=?`,
    )
    .bind(hallId)
    .all<PhotoRow>();
  return results;
}

async function loadPanorama(db: D1Database, id: string): Promise<HallPanorama> {
  const [row, { results }] = await Promise.all([
    db
      .prepare(`SELECT ${COLUMNS} FROM hall_panoramas p WHERE p.id=?`)
      .bind(id)
      .first<PanoramaRow>(),
    db
      .prepare(
        'SELECT panorama_id,variant,size_bytes FROM hall_panorama_photos WHERE panorama_id=?',
      )
      .bind(id)
      .all<PhotoRow>(),
  ]);
  if (!row) throw notFound('写真が見つかりません');
  return toPanoramas([row], results)[0];
}

const toHall = (row: {
  id: string;
  name: string;
  hall_shape: HallSize['hallShape'];
  width_m: number;
  depth_m: number;
  takasago_x: number;
  takasago_y: number;
  splat_object_key: string | null;
  splat_size_bytes: number | null;
  splat_alignment: string | null;
}): PanoramaHall => ({
  id: row.id,
  name: row.name,
  hallShape: row.hall_shape,
  widthM: row.width_m,
  depthM: row.depth_m,
  takasagoX: row.takasago_x,
  takasagoY: row.takasago_y,
  splat: row.splat_object_key
    ? {
        url: hallSplatUrl(row.id),
        sizeBytes: row.splat_size_bytes ?? null,
        alignment: row.splat_alignment ? (JSON.parse(row.splat_alignment) as SplatAlignment) : null,
      }
    : null,
});

async function linksOf(db: D1Database, hallId: string, activeOnly: boolean) {
  const { results } = await db
    .prepare(
      `SELECT l.from_id,l.to_id FROM hall_panorama_links l
       JOIN hall_panoramas a ON a.id=l.from_id JOIN hall_panoramas b ON b.id=l.to_id
       WHERE a.hall_id=? AND b.hall_id=? ${activeOnly ? 'AND a.active=1 AND b.active=1' : ''}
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

/** 扱える会場の地点か。無ければ 404 */
async function manageablePanorama(
  db: D1Database,
  actor: Actor,
  venueId: string,
  hallId: string,
  id: string,
) {
  await manageableHall(db, actor, venueId, hallId);
  const row = await db
    .prepare('SELECT id FROM hall_panoramas WHERE id=? AND hall_id=?')
    .bind(id, hallId)
    .first();
  if (!row) throw notFound('写真が見つかりません');
}

const venueFull = () =>
  unprocessable('式場の写真と3Dの容量が上限に達しています。使わない写真や3Dを削除してください');

/** スタッフの登録画面用。停止中の地点も含め、式場の使用量も返す */
export async function listHallPanoramas(
  db: D1Database,
  actor: Actor,
  venueId: string,
  hallId: string,
) {
  const hall = await manageableHall(db, actor, venueId, hallId);
  const [{ results }, photos, usage, links] = await Promise.all([
    db
      .prepare(
        `SELECT ${COLUMNS} FROM hall_panoramas p WHERE p.hall_id=? ORDER BY p.sort_order,p.id`,
      )
      .bind(hallId)
      .all<PanoramaRow>(),
    photosOfHall(db, hallId),
    db.prepare(`SELECT ${VENUE_USAGE} AS used`).bind(venueId).first<{ used: number }>(),
    linksOf(db, hallId, false),
  ]);
  return {
    hall,
    panoramas: toPanoramas(results, photos),
    links,
    usedBytes: usage?.used ?? 0,
  };
}

/**
 * 写真を登録して地点を1つ作る。R2 に置いてから、D1 で容量を確かめつつ地点と写真を入れる。
 * 入らなければ R2 の写真を消す。位置は会場図の中央に置き、あとで会場図の上で動かす。
 */
export async function createHallPanorama(
  db: D1Database,
  bucket: R2Bucket,
  actor: Actor,
  venueId: string,
  hallId: string,
  bytes: Uint8Array,
  variant: PanoramaVariant = 'normal',
): Promise<HallPanorama> {
  await manageableHall(db, actor, venueId, hallId);
  const id = crypto.randomUUID();
  const objectKey = `halls/${hallId}/${id}.webp`;
  await bucket.put(objectKey, bytes, { httpMetadata: { contentType: 'image/webp' } });
  const [point] = await db.batch([
    db
      .prepare(
        `INSERT INTO hall_panoramas(id,hall_id,x,y,height_m,sort_order)
         SELECT ?,h.id,0.5,0.5,?,
           COALESCE((SELECT MAX(sort_order) FROM hall_panoramas WHERE hall_id=h.id),0)+1
         FROM venue_halls h WHERE h.id=? AND h.venue_id=? AND ${canManage}
           AND ${VENUE_USAGE}+?<=?`,
      )
      .bind(
        id,
        PANORAMA_HEIGHT_DEFAULT,
        hallId,
        venueId,
        actor.id,
        venueId,
        venueId,
        bytes.byteLength,
        PANORAMA_VENUE_MAX_BYTES,
      ),
    db
      .prepare(
        `INSERT INTO hall_panorama_photos(panorama_id,variant,object_key,size_bytes)
         SELECT id,?,?,? FROM hall_panoramas WHERE id=?`,
      )
      .bind(variant, objectKey, bytes.byteLength, id),
  ]);
  if (!point.meta.changes) {
    await bucket.delete(objectKey);
    throw venueFull();
  }
  await audit(db, actor.id, 'hall_panorama.create', 'hall_panoramas', id, { hallId, variant });
  return loadPanorama(db, id);
}

/**
 * 地点に照明の写真を登録する。同じ照明の写真があれば差し替え、前の写真は R2 から消す。
 * 写真は毎回新しい名前で置くので、差し替えに失敗しても前の写真は残る。
 */
export async function putHallPanoramaPhoto(
  db: D1Database,
  bucket: R2Bucket,
  actor: Actor,
  venueId: string,
  hallId: string,
  id: string,
  variant: PanoramaVariant,
  bytes: Uint8Array,
): Promise<HallPanorama> {
  await manageablePanorama(db, actor, venueId, hallId, id);
  const old = await db
    .prepare(
      'SELECT object_key,size_bytes FROM hall_panorama_photos WHERE panorama_id=? AND variant=?',
    )
    .bind(id, variant)
    .first<{ object_key: string; size_bytes: number }>();
  const objectKey = `halls/${hallId}/${id}-${variant}-${crypto.randomUUID()}.webp`;
  await bucket.put(objectKey, bytes, { httpMetadata: { contentType: 'image/webp' } });
  // 差し替えのときは前の写真の大きさを引いて容量を見る。前の写真が同時に変わっていたら入れない
  const row = await db
    .prepare(
      `INSERT INTO hall_panorama_photos(panorama_id,variant,object_key,size_bytes)
       SELECT p.id,?,?,? FROM hall_panoramas p JOIN venue_halls h ON h.id=p.hall_id
       WHERE p.id=? AND h.id=? AND h.venue_id=? AND ${canManage}
         AND ${VENUE_USAGE}-?+?<=?
         AND COALESCE((SELECT object_key FROM hall_panorama_photos WHERE panorama_id=p.id AND variant=?),'')=?
       ON CONFLICT(panorama_id,variant) DO UPDATE SET object_key=excluded.object_key,
         size_bytes=excluded.size_bytes,updated_at=CURRENT_TIMESTAMP
       RETURNING panorama_id`,
    )
    .bind(
      variant,
      objectKey,
      bytes.byteLength,
      id,
      hallId,
      venueId,
      actor.id,
      venueId,
      venueId,
      old?.size_bytes ?? 0,
      bytes.byteLength,
      PANORAMA_VENUE_MAX_BYTES,
      variant,
      old?.object_key ?? '',
    )
    .first();
  if (!row) {
    await bucket.delete(objectKey);
    throw venueFull();
  }
  if (old) await bucket.delete(old.object_key);
  await audit(db, actor.id, 'hall_panorama.photo', 'hall_panoramas', id, {
    hallId,
    variant,
    replaced: Boolean(old),
  });
  return loadPanorama(db, id);
}

/** 地点の照明の写真を1枚消す。最後の1枚は消さない（地点ごと消す） */
export async function deleteHallPanoramaPhoto(
  db: D1Database,
  bucket: R2Bucket,
  actor: Actor,
  venueId: string,
  hallId: string,
  id: string,
  variant: PanoramaVariant,
): Promise<HallPanorama> {
  await manageablePanorama(db, actor, venueId, hallId, id);
  const row = await db
    .prepare(
      `DELETE FROM hall_panorama_photos AS f WHERE f.panorama_id=? AND f.variant=?
         AND (SELECT COUNT(*) FROM hall_panorama_photos WHERE panorama_id=f.panorama_id)>1
       RETURNING object_key`,
    )
    .bind(id, variant)
    .first<{ object_key: string }>();
  if (!row) {
    const exists = await db
      .prepare('SELECT 1 FROM hall_panorama_photos WHERE panorama_id=? AND variant=?')
      .bind(id, variant)
      .first();
    if (!exists) throw notFound('写真が見つかりません');
    throw unprocessable('地点の最後の写真は消せません。地点ごと削除してください');
  }
  await bucket.delete(row.object_key);
  await audit(db, actor.id, 'hall_panorama.photo_delete', 'hall_panoramas', id, {
    hallId,
    variant,
  });
  return loadPanorama(db, id);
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
       RETURNING id`,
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
    .first();
  if (!row) {
    await manageableHall(db, actor, venueId, hallId);
    throw notFound('写真が見つかりません');
  }
  await audit(db, actor.id, 'hall_panorama.update', 'hall_panoramas', id, { hallId });
  return loadPanorama(db, id);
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
       RETURNING id`,
    )
    .bind(yawOffset, id, hallId, venueId, actor.id, venueId)
    .first();
  if (!row) {
    await manageableHall(db, actor, venueId, hallId);
    throw notFound('写真が見つかりません');
  }
  await audit(db, actor.id, 'hall_panorama.yaw', 'hall_panoramas', id, { hallId, yawOffset });
  return loadPanorama(db, id);
}

/** 地点を消す。D1 の行（写真・つながり）を先に消し、R2 は後から消す（失敗しても見えなくなる） */
export async function deleteHallPanorama(
  db: D1Database,
  bucket: R2Bucket,
  actor: Actor,
  venueId: string,
  hallId: string,
  id: string,
) {
  const { results: photos } = await db
    .prepare('SELECT object_key FROM hall_panorama_photos WHERE panorama_id=?')
    .bind(id)
    .all<{ object_key: string }>();
  const row = await db
    .prepare(
      `DELETE FROM hall_panoramas AS p
       WHERE p.id=? AND p.hall_id=(SELECT h.id FROM venue_halls h WHERE h.id=? AND h.venue_id=?) AND ${canManage}
       RETURNING id`,
    )
    .bind(id, hallId, venueId, actor.id, venueId)
    .first();
  if (!row) {
    await manageableHall(db, actor, venueId, hallId);
    throw notFound('写真が見つかりません');
  }
  if (photos.length > 0) await bucket.delete(photos.map((f) => f.object_key));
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

const splatKey = (hallId: string, splatId: string) => `halls/${hallId}/splat-${splatId}.spz`;

/**
 * 3D再構成（SPZ）の登録を始める（#964）。続けて uploadHallSplatPart で順に送り、completeHallSplat で確定する。
 * 途中でやめた分は会場に結び付かず、R2 が7日で捨てる。
 */
export async function startHallSplat(
  db: D1Database,
  bucket: R2Bucket,
  actor: Actor,
  venueId: string,
  hallId: string,
): Promise<{ splatId: string; uploadId: string }> {
  await manageableHall(db, actor, venueId, hallId);
  const splatId = crypto.randomUUID();
  const upload = await bucket.createMultipartUpload(splatKey(hallId, splatId), {
    httpMetadata: { contentType: 'application/octet-stream' },
  });
  // ローカルの R2（getPlatformProxy）ではプロパティも Promise で返る
  return { splatId, uploadId: await upload.uploadId };
}

export async function uploadHallSplatPart(
  db: D1Database,
  bucket: R2Bucket,
  actor: Actor,
  venueId: string,
  hallId: string,
  target: { splatId: string; uploadId: string; partNumber: number },
  bytes: Uint8Array,
): Promise<SplatPart> {
  await manageableHall(db, actor, venueId, hallId);
  const upload = await bucket.resumeMultipartUpload(
    splatKey(hallId, target.splatId),
    target.uploadId,
  );
  const { partNumber, etag } = await upload.uploadPart(target.partNumber, bytes);
  return { partNumber, etag };
}

/** 送り終えた3D再構成を確かめて会場に結び付ける。前のものがあれば差し替え、R2 から消す */
export async function completeHallSplat(
  db: D1Database,
  bucket: R2Bucket,
  actor: Actor,
  venueId: string,
  hallId: string,
  input: { splatId: string; uploadId: string; parts: SplatPart[] },
): Promise<PanoramaHall> {
  await manageableHall(db, actor, venueId, hallId);
  const objectKey = splatKey(hallId, input.splatId);
  const old = await db
    .prepare('SELECT splat_object_key,splat_size_bytes FROM venue_halls WHERE id=?')
    .bind(hallId)
    .first<{ splat_object_key: string | null; splat_size_bytes: number | null }>();
  const upload = await bucket.resumeMultipartUpload(objectKey, input.uploadId);
  const { size } = await upload.complete(input.parts).catch(() => {
    throw unprocessable('3Dデータを受け取れませんでした。もう一度ファイルを選んでください');
  });
  const file = size > SPLAT_MAX_BYTES ? null : await bucket.get(objectKey);
  const reason =
    size > SPLAT_MAX_BYTES
      ? SPLAT_TOO_LARGE
      : file && (await isSpz(file.body as unknown as ReadableStream<Uint8Array<ArrayBuffer>>))
        ? null
        : SPLAT_NOT_SPZ;
  if (reason) {
    await bucket.delete(objectKey);
    throw badRequest([{ field: 'file', reason }]);
  }
  // 差し替えのときは前の大きさを引いて容量を見る。前のものが同時に変わっていたら入れない
  const row = await db
    .prepare(
      `UPDATE venue_halls AS h SET splat_object_key=?,splat_size_bytes=?,splat_alignment=NULL
       WHERE h.id=? AND h.venue_id=? AND ${canManage} AND h.splat_object_key IS ?
         AND ${VENUE_USAGE}-?+?<=?
       RETURNING ${HALL_COLUMNS.replaceAll('h.', '')}`,
    )
    .bind(
      objectKey,
      size,
      hallId,
      venueId,
      actor.id,
      venueId,
      old?.splat_object_key ?? null,
      venueId,
      old?.splat_size_bytes ?? 0,
      size,
      PANORAMA_VENUE_MAX_BYTES,
    )
    .first<Parameters<typeof toHall>[0]>();
  if (!row) {
    await bucket.delete(objectKey);
    throw venueFull();
  }
  if (old?.splat_object_key) await bucket.delete(old.splat_object_key);
  await audit(db, actor.id, 'hall_splat.save', 'venue_halls', hallId, {
    sizeBytes: size,
    replaced: Boolean(old?.splat_object_key),
  });
  return toHall(row);
}

/** 3D再構成を会場図に合わせた向き・縮尺・位置を保存する（#965） */
export async function setHallSplatAlignment(
  db: D1Database,
  actor: Actor,
  venueId: string,
  hallId: string,
  alignment: SplatAlignment,
): Promise<PanoramaHall> {
  await manageableHall(db, actor, venueId, hallId);
  const row = await db
    .prepare(
      `UPDATE venue_halls SET splat_alignment=?
       WHERE id=? AND venue_id=? AND ${canManage} AND splat_object_key IS NOT NULL
       RETURNING ${HALL_COLUMNS.replaceAll('h.', '')}`,
    )
    .bind(JSON.stringify(alignment), hallId, venueId, actor.id, venueId)
    .first<Parameters<typeof toHall>[0]>();
  if (!row) throw notFound('3Dデータが見つかりません');
  await audit(db, actor.id, 'hall_splat.align', 'venue_halls', hallId, { ...alignment });
  return toHall(row);
}

/** 3D再構成を会場から外し、R2 からも消す */
export async function deleteHallSplat(
  db: D1Database,
  bucket: R2Bucket,
  actor: Actor,
  venueId: string,
  hallId: string,
) {
  await manageableHall(db, actor, venueId, hallId);
  const old = await db
    .prepare('SELECT splat_object_key FROM venue_halls WHERE id=?')
    .bind(hallId)
    .first<{ splat_object_key: string | null }>();
  const row = await db
    .prepare(
      `UPDATE venue_halls SET splat_object_key=NULL,splat_size_bytes=NULL,splat_alignment=NULL
       WHERE id=? AND venue_id=? AND ${canManage} AND splat_object_key=? RETURNING id`,
    )
    .bind(hallId, venueId, actor.id, venueId, old?.splat_object_key ?? null)
    .first();
  if (!row || !old?.splat_object_key) throw notFound('3Dデータが見つかりません');
  await bucket.delete(old.splat_object_key);
  await audit(db, actor.id, 'hall_splat.delete', 'venue_halls', hallId, {});
}

/** 写真を見られる人。式場のスタッフと、会場がこの会場の案件の新郎新婦。? に actor.id を入れる */
const canView = `EXISTS (SELECT 1 FROM user_profiles a WHERE a.id=? AND a.status='active' AND (
  a.role='system_admin' OR (a.role IN ('admin','planner') AND a.venue_id=h.venue_id)
  OR (a.role='couple' AND a.venue_id=h.venue_id AND EXISTS (
    SELECT 1 FROM wedding_cases c JOIN couple_profiles cp ON cp.case_id=c.id AND cp.user_id=a.id
    WHERE c.hall_id=h.id AND c.venue_id=h.venue_id AND c.archived_at IS NULL))))`;

/** 写真の配信。新郎新婦には利用中の地点の写真だけを出す。見られない写真は有無を明かさず 404 */
export async function panoramaImage(
  db: D1Database,
  bucket: R2Bucket,
  user: Pick<AppUser, 'id' | 'role'>,
  hallId: string,
  id: string,
  variant: PanoramaVariant,
): Promise<Response> {
  const row = await db
    .prepare(
      `SELECT f.object_key FROM hall_panorama_photos f
       JOIN hall_panoramas p ON p.id=f.panorama_id JOIN venue_halls h ON h.id=p.hall_id
       WHERE f.panorama_id=? AND f.variant=? AND p.hall_id=? AND (p.active=1 OR ?<>'couple') AND ${canView}`,
    )
    .bind(id, variant, hallId, user.role, user.id)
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
 * 会場の3D再構成（splat、#440）の配信。見られる人は写真と同じ（式場のスタッフ／会場の案件の新郎新婦）。
 * 20MB を超えるので、R2 の本体を読み込まずにそのまま流す（Workers のメモリ 128MB を超えないように）。
 * 見られない会場・splat の無い会場は有無を明かさず 404。
 */
export async function hallSplat(
  db: D1Database,
  bucket: R2Bucket,
  user: Pick<AppUser, 'id'>,
  hallId: string,
): Promise<Response> {
  const row = await db
    .prepare(
      `SELECT h.splat_object_key FROM venue_halls h
       WHERE h.id=? AND h.splat_object_key IS NOT NULL AND ${canView}`,
    )
    .bind(hallId, user.id)
    .first<{ splat_object_key: string }>();
  if (!row) throw notFound();
  const object = await bucket.get(row.splat_object_key);
  if (!object) throw notFound();
  return new Response(object.body as unknown as ReadableStream, {
    headers: {
      'content-type': 'application/octet-stream',
      'content-length': String(object.size),
      'x-content-type-options': 'nosniff',
      // 写真と同じく、所属が変わったらすぐ見えなくする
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
  const [{ results }, photos, links] = await Promise.all([
    db
      .prepare(
        `SELECT ${COLUMNS} FROM hall_panoramas p WHERE p.hall_id=? AND p.active=1 ORDER BY p.sort_order,p.id`,
      )
      .bind(hallRow.id)
      .all<PanoramaRow>(),
    photosOfHall(db, hallRow.id),
    linksOf(db, hallRow.id, true),
  ]);
  const panoramas = toPanoramas(results, photos);
  if (panoramas.length === 0) return null;
  return { hall: toHall(hallRow), panoramas, links };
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
