/**
 * 会場の3D（splat）を真上から見た画像を作る（#965）。会場図に合わせる画面（SplatAligner.tsx）が動的 import する。
 * 天井が写ると床の上が見えないので、床から部屋の高さの途中までだけを写す。
 */
import { SparkRenderer, SplatMesh } from '@sparkjsdev/spark';
import { OrthographicCamera, Scene, Vector3, WebGLRenderer } from 'three';

import { type SplatAlignment, floorLevel, quantile } from '@/lib/splatAlign';

import { placeSplat } from './placeSplat';

/** 画像の長い辺（px） */
const IMAGE_PX = 1200;
/** 床から天井までのうち、写す高さの割合。卓や椅子は入り、天井・照明は入らない */
const CUT = 0.5;

/** 真上から見た範囲（three の X・Z） */
export interface GroundRect {
  x: number;
  z: number;
  width: number;
  depth: number;
}

/** 起こしたあと（flip 適用後）の3Dの広がり */
export interface SplatExtent {
  rect: GroundRect;
  floor: number;
  ceiling: number;
}

export interface SplatTopView {
  extent: (flip: boolean) => SplatExtent;
  /**
   * 置き方を決めて rect の範囲を真上から描き、画像の URL を返す。呼び出しは順に処理する。
   * 順番が来たときに isCurrent が false なら描かずに null を返す（ドラッグ中に古い描画をためない）
   */
  render: (
    alignment: SplatAlignment,
    extent: SplatExtent,
    rect: GroundRect,
    isCurrent: () => boolean,
  ) => Promise<string | null>;
  dispose: () => void;
}

export async function createSplatTopView(url: string): Promise<SplatTopView> {
  const renderer = new WebGLRenderer({ antialias: false });
  renderer.setClearColor(0xffffff);
  const scene = new Scene();
  // 並べ替えが終わってから1枚だけ描く。真上からの正投影なので、奥行きは高さで比べる
  const spark = new SparkRenderer({ renderer, autoUpdate: false, sortRadial: false });
  const splat = new SplatMesh({ url });
  scene.add(spark, splat);
  const dispose = () => {
    splat.dispose();
    spark.dispose();
    renderer.dispose();
  };
  try {
    await splat.initialized;
  } catch (error) {
    dispose();
    throw error;
  }

  const count = splat.splats!.getNumSplats();
  const [xs, ys, zs, flat] = [0, 1, 2, 3].map(() => new Float32Array(count));
  const normal = new Vector3();
  splat.forEachSplat((i, center, scales, quaternion, opacity) => {
    xs[i] = center.x;
    ys[i] = center.y;
    zs[i] = center.z;
    // いちばん薄い軸を面の向きとみなし、水平で不透明な点ほど重くする。広さは掛けない
    // （空中に浮く大きくぼやけた点が床より重くなる）
    const { x, y, z } = scales;
    const thin = Math.min(x, y, z);
    normal.set(Number(thin === x), Number(thin !== x && thin === y), 0);
    if (thin !== x && thin !== y) normal.z = 1;
    flat[i] = opacity * normal.applyQuaternion(quaternion).y ** 4;
  });

  let queue: Promise<unknown> = Promise.resolve();
  return {
    extent: (flip) => {
      const heights = flip ? ys.map((v) => -v) : ys;
      const depths = flip ? zs.map((v) => -v) : zs;
      const range = (values: Float32Array) => {
        const low = quantile(values, 0.005);
        const high = quantile(values, 0.995);
        const margin = (high - low) * 0.05;
        return { at: low - margin, size: high - low + margin * 2 };
      };
      const x = range(xs);
      const z = range(depths);
      return {
        rect: { x: x.at, z: z.at, width: x.size, depth: z.size },
        floor: floorLevel(heights, flat),
        ceiling: quantile(heights, 0.995),
      };
    },
    render: (alignment, extent, rect, isCurrent) => {
      const image = queue.then(async () => {
        if (!isCurrent()) return null;
        placeSplat(splat, alignment);
        const height = (extent.ceiling - extent.floor) * alignment.scale;
        const camera = new OrthographicCamera(
          -rect.width / 2,
          rect.width / 2,
          rect.depth / 2,
          -rect.depth / 2,
          0,
          height,
        );
        // 会場図と同じく、上が −Z になるように見下ろす
        camera.up.set(0, 0, -1);
        camera.position.set(
          rect.x + rect.width / 2,
          extent.floor * alignment.scale + alignment.y + height * CUT,
          rect.z + rect.depth / 2,
        );
        camera.lookAt(camera.position.x, camera.position.y - 1, camera.position.z);
        camera.updateMatrixWorld();
        const px = IMAGE_PX / Math.max(rect.width, rect.depth);
        renderer.setSize(Math.round(rect.width * px), Math.round(rect.depth * px), false);
        await spark.update({ scene, camera });
        renderer.render(scene, camera);
        return renderer.domElement.toDataURL('image/jpeg', 0.85);
      });
      queue = image.catch(() => {});
      return image;
    },
    dispose,
  };
}
