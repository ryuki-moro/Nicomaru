import { LIST_PAGE_SIZE } from '@/lib/constants';
import { badRequest } from '@/lib/errors';

// 取得範囲を32bitの正の整数以内に制限する。次ページ判定用の1件も含める。
const MAX_OFFSET = 2_147_483_647;
export const MAX_LIST_PAGE = Math.floor((MAX_OFFSET - LIST_PAGE_SIZE) / LIST_PAGE_SIZE) + 1;

/** 不正な ?page= は1ページ目として扱う。重複指定も受け付けない。 */
export function resolvePage(raw: string | string[] | null | undefined): number {
  if (typeof raw !== 'string' || !/^[0-9]+$/.test(raw)) return 1;
  const page = Number(raw);
  return Number.isSafeInteger(page) && page >= 1 && page <= MAX_LIST_PAGE ? page : 1;
}

/** 一覧APIの ?offset=。未指定・空は0、32bit範囲の0以上の整数以外は丸めずに 400 にする。 */
export function readOffset(raw: string | null): number {
  if (raw === null || raw === '') return 0;
  const offset = Number(raw);
  if (!/^[0-9]+$/.test(raw) || offset > MAX_OFFSET) {
    throw badRequest([{ field: 'offset', reason: '0以上の整数を指定してください' }]);
  }
  return offset;
}
