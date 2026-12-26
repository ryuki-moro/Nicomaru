import { type Object3D, Quaternion, Vector3 } from 'three';

import type { SplatAlignment } from '@/lib/splatAlign';

const FLIP = new Quaternion(1, 0, 0, 0);
const UP = new Vector3(0, 1, 0);

/** splat を会場図の座標に置く（#965）。合わせていないもの（null）は元の座標のまま */
export function placeSplat(splat: Object3D, alignment: SplatAlignment | null) {
  splat.quaternion.setFromAxisAngle(UP, alignment?.yaw ?? 0);
  if (alignment?.flip) splat.quaternion.multiply(FLIP);
  splat.scale.setScalar(alignment?.scale ?? 1);
  splat.position.set(alignment?.x ?? 0, alignment?.y ?? 0, alignment?.z ?? 0);
  splat.updateMatrixWorld();
}
