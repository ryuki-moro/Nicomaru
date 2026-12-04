/**
 * 会場の360度写真（#414、hall_panoramas・#419 hall_panorama_photos）の共通部分。サーバーとブラウザーの両方で使う。
 *
 * 座標は会場図と同じ割合（左上 0・右下 1、高砂が上）。実寸は会場（venue_halls）の幅・奥行き。
 * 向きは「会場図の上（高砂側）が 0、右回りが正」のラジアン。写真の中心がどちらを向いているかの
 * ずれ（yaw_offset）は #415 で補正する。今は 0 のまま、写真の中心が会場図の上を向いている前提で扱う。
 */
import type { HallSize } from '@/lib/seating/layout';

/** アップロード前にブラウザーで縮める長辺（正距円筒の横幅） */
export const PANORAMA_MAX_WIDTH = 6144;
/** 1枚の上限。6144×3072 の WebP（画質 0.85）は数MBに収まる */
export const PANORAMA_MAX_BYTES = 15 * 1024 * 1024;
/** 式場ごとの合計の上限（storage_files の案件上限とは別枠） */
export const PANORAMA_VENUE_MAX_BYTES = 1024 * 1024 * 1024;
export const PANORAMA_HEIGHT_DEFAULT = 1.5;
export const PANORAMA_HEIGHT_MIN = 0.3;
export const PANORAMA_HEIGHT_MAX = 10;

/** 照明の種類（#419）。1つの地点に種類ごとの写真を1枚ずつ持てる。並びは切り替えのボタンの順 */
export const PANORAMA_VARIANTS = [
  { id: 'normal', label: '通常' },
  { id: 'reception', label: '披露宴' },
  { id: 'dark', label: '暗転' },
] as const;
export type PanoramaVariant = (typeof PANORAMA_VARIANTS)[number]['id'];
export const PANORAMA_VARIANT_IDS = PANORAMA_VARIANTS.map((v) => v.id) as [
  PanoramaVariant,
  ...PanoramaVariant[],
];
export const variantLabel = (id: PanoramaVariant) =>
  PANORAMA_VARIANTS.find((v) => v.id === id)!.label;

/** 地点で見せる照明。選んでいる照明がその地点に無ければ、地点の最初の写真（通常があれば通常） */
export const pickVariant = (available: readonly PanoramaVariant[], wanted: PanoramaVariant) =>
  available.includes(wanted) ? wanted : available[0];

export interface PanoramaPoint {
  id: string;
  x: number;
  y: number;
}

export type PanoramaLink = [string, string];

/** つながりは向きを持たないので、id の小さい方を先にして1組を1つに揃える */
export const linkKey = (a: string, b: string): PanoramaLink => (a < b ? [a, b] : [b, a]);

/** 会場図上の2地点の距離（m） */
export function distanceM(a: PanoramaPoint, b: PanoramaPoint, hall: HallSize): number {
  return Math.hypot((b.x - a.x) * hall.widthM, (b.y - a.y) * hall.depthM);
}

/** from から見た to の向き（会場図の上が 0、右回りが正のラジアン） */
export function bearing(from: PanoramaPoint, to: PanoramaPoint, hall: HallSize): number {
  return Math.atan2((to.x - from.x) * hall.widthM, -(to.y - from.y) * hall.depthM);
}

/**
 * 近い地点同士のつながりを作る。全地点が行き来できるよう最小全域木を作り、
 * さらに各地点から近い2地点へつなぐ（遠回りを減らす）。
 */
export function autoLinks(points: PanoramaPoint[], hall: HallSize): PanoramaLink[] {
  const pairs: { a: string; b: string; d: number }[] = [];
  points.forEach((a, i) =>
    points.slice(i + 1).forEach((b) => pairs.push({ a: a.id, b: b.id, d: distanceM(a, b, hall) })),
  );
  pairs.sort((p, q) => p.d - q.d);
  const parent = new Map(points.map((p) => [p.id, p.id]));
  const root = (id: string): string => {
    const up = parent.get(id) ?? id;
    return up === id ? id : root(up);
  };
  const links = new Map<string, PanoramaLink>();
  const add = (a: string, b: string) => {
    const link = linkKey(a, b);
    links.set(link.join(':'), link);
  };
  for (const { a, b } of pairs) {
    if (root(a) === root(b)) continue;
    parent.set(root(a), root(b));
    add(a, b);
  }
  for (const p of points) {
    pairs
      .filter((q) => q.a === p.id || q.b === p.id)
      .slice(0, 2)
      .forEach((q) => add(q.a, q.b));
  }
  return [...links.values()].sort((p, q) => p.join(':').localeCompare(q.join(':')));
}

/**
 * WebP の中に Exif・XMP（撮影位置などが入る）が無いかを見る。RIFF のチャンクを順にたどる。
 * WebP でないもの・画像のチャンク（VP8 / VP8L）が無いものは 'invalid'。
 */
export function inspectWebp(bytes: Uint8Array): 'ok' | 'metadata' | 'invalid' {
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 20 || tag(0) !== 'RIFF' || tag(8) !== 'WEBP') return 'invalid';
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 12;
  let image = false;
  while (at + 8 <= bytes.length) {
    const name = tag(at);
    if (name === 'EXIF' || name === 'XMP ') return 'metadata';
    if (name === 'VP8 ' || name === 'VP8L') image = true;
    at += 8 + view.getUint32(at + 4, true);
    at += at % 2; // チャンクは偶数バイトに揃う
  }
  return image && at === bytes.length ? 'ok' : 'invalid';
}
