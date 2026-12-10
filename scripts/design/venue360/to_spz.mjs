// Brush の出力（PLY）を SPZ に変換し、座標を Blender から three.js（会場の実寸）に直す。
//
// 使い方（Spark はアプリの依存にしないので、リポジトリの外に入れたものを指す）:
//   node scripts/design/venue360/to_spz.mjs <spark.module.js> <in.ply> <out.spz> [--max-sh 3]
//
// 座標: Blender (Xb, Yb, Zb) → three (X, Y, Z) = (Xb, Zb, -Yb)。X 軸まわりに -90 度の回転（縮尺 1・平行移動なし）。
// 変換後は X = x × 18m、Z = y × 12m（会場図の割合 x, y）、Y = 床からの高さ(m)。
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const [sparkPath, inPath, outPath, ...rest] = process.argv.slice(2);
if (!outPath) {
  console.error('usage: node to_spz.mjs <spark.module.js> <in.ply> <out.spz> [--max-sh 3]');
  process.exit(2);
}
const maxSh = rest.includes('--max-sh') ? Number(rest[rest.indexOf('--max-sh') + 1]) : 3;

const { transcodeSpz } = await import(pathToFileURL(sparkPath).href);
const s = Math.SQRT1_2;
const { fileBytes } = await transcodeSpz({
  inputs: [
    {
      fileBytes: new Uint8Array(readFileSync(inPath)),
      pathOrUrl: inPath,
      transform: { quaternion: [-s, 0, 0, s] }, // [x, y, z, w]
    },
  ],
  maxSh,
});
writeFileSync(outPath, fileBytes);
console.log(`${outPath}: ${(fileBytes.length / 1e6).toFixed(2)} MB (maxSh ${maxSh})`);
