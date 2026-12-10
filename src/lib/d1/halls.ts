/**
 * 会場（ホール）の実寸（#412、venue_halls）の D1 版。
 *
 *   - 登録・変更: system_admin と、その式場の admin・planner（ロール・所属・停止状態は DB の現在値）
 *   - 案件の会場（wedding_cases.hall_id）の設定は cases.ts の patchCase が行う
 *   - 席次の会場図に使う実寸は、案件に触れられる人（scope）なら読める
 */
import type { AppUser } from '@/lib/auth/session';
import { forbidden, notFound } from '@/lib/errors';
import type { HallShape, HallSize } from '@/lib/seating/layout';
import type { venueHallSchema } from '@/lib/validation';
import type { D1Database } from '@cloudflare/workers-types';
import type { z } from 'zod';
import { audit } from './admin';
import { scope } from './cases';

type Actor = Pick<AppUser, 'id'>;
type HallInput = z.infer<typeof venueHallSchema>;

export interface VenueHall extends HallSize {
  id: string;
  name: string;
  active: boolean;
}

interface HallRow {
  id: string;
  name: string;
  hall_shape: HallShape;
  width_m: number;
  depth_m: number;
  takasago_x: number;
  takasago_y: number;
  active: number;
}

const COLUMNS = 'id,name,hall_shape,width_m,depth_m,takasago_x,takasago_y,active';

const toHall = (row: HallRow): VenueHall => ({
  id: row.id,
  name: row.name,
  hallShape: row.hall_shape,
  widthM: row.width_m,
  depthM: row.depth_m,
  takasagoX: row.takasago_x,
  takasagoY: row.takasago_y,
  active: Boolean(row.active),
});

/** 式場の会場を扱えるか。2つの ? に actor.id と式場の id を入れる */
export const canManage = `EXISTS (SELECT 1 FROM user_profiles a WHERE a.id=? AND a.status='active' AND (
  a.role='system_admin' OR (a.role IN ('admin','planner') AND a.venue_id=?)))`;

/** 式場名と会場の一覧（利用中を先に名前順）。扱えない式場は 403、無い式場は 404。 */
export async function listVenueHalls(db: D1Database, actor: Actor, venueId: string) {
  const venue = await db
    .prepare(`SELECT id,name, ${canManage} AS allowed FROM venues WHERE id=?`)
    .bind(actor.id, venueId, venueId)
    .first<{ id: string; name: string; allowed: number }>();
  if (!venue) throw notFound('式場が見つかりません');
  if (!venue.allowed) throw forbidden();
  const { results } = await db
    .prepare(`SELECT ${COLUMNS} FROM venue_halls WHERE venue_id=? ORDER BY active DESC, name, id`)
    .bind(venueId)
    .all<HallRow>();
  return { venue: { id: venue.id, name: venue.name }, halls: results.map(toHall) };
}

export async function createVenueHall(
  db: D1Database,
  actor: Actor,
  venueId: string,
  input: HallInput,
): Promise<VenueHall> {
  const row = await db
    .prepare(
      `INSERT INTO venue_halls(id,venue_id,name,hall_shape,width_m,depth_m,takasago_x,takasago_y,active)
       SELECT ?,v.id,?,?,?,?,?,?,? FROM venues v WHERE v.id=? AND ${canManage} RETURNING ${COLUMNS}`,
    )
    .bind(
      crypto.randomUUID(),
      input.name,
      input.hallShape,
      input.widthM,
      input.depthM,
      input.takasagoX,
      input.takasagoY,
      Number(input.active),
      venueId,
      actor.id,
      venueId,
    )
    .first<HallRow>();
  if (!row) {
    // 式場が無いのか、扱えないのかを分けて返す
    await listVenueHalls(db, actor, venueId);
    throw forbidden();
  }
  await audit(db, actor.id, 'venue_hall.create', 'venue_halls', row.id, { venueId });
  return toHall(row);
}

export async function updateVenueHall(
  db: D1Database,
  actor: Actor,
  venueId: string,
  hallId: string,
  input: HallInput,
): Promise<VenueHall> {
  const row = await db
    .prepare(
      `UPDATE venue_halls SET name=?,hall_shape=?,width_m=?,depth_m=?,takasago_x=?,takasago_y=?,active=?,updated_at=CURRENT_TIMESTAMP
       WHERE id=? AND venue_id=? AND ${canManage} RETURNING ${COLUMNS}`,
    )
    .bind(
      input.name,
      input.hallShape,
      input.widthM,
      input.depthM,
      input.takasagoX,
      input.takasagoY,
      Number(input.active),
      hallId,
      venueId,
      actor.id,
      venueId,
    )
    .first<HallRow>();
  if (!row) {
    await listVenueHalls(db, actor, venueId);
    throw notFound('会場が見つかりません');
  }
  await audit(db, actor.id, 'venue_hall.update', 'venue_halls', hallId, { venueId });
  return toHall(row);
}

/** 案件の会場の実寸。会場が未設定なら null（会場図は今までどおり）。 */
export async function loadCaseHallSize(
  db: D1Database,
  user: Actor,
  caseId: string,
): Promise<HallSize | null> {
  const row = await db
    .prepare(
      `SELECT h.${COLUMNS.split(',').join(',h.')} FROM wedding_cases c
       JOIN venue_halls h ON h.id=c.hall_id AND h.venue_id=c.venue_id
       WHERE c.id=? AND ${scope}`,
    )
    .bind(caseId, user.id)
    .first<HallRow>();
  if (!row) return null;
  const { hallShape, widthM, depthM, takasagoX, takasagoY } = toHall(row);
  return { hallShape, widthM, depthM, takasagoX, takasagoY };
}
