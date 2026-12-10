/**
 * VRゴーグルで会場の360度写真を見る画面の描画（#438）。three.js の WebXR（renderer.xr）を使う。
 * three は大きいので、この file は「VRで見る」を押したときだけ動的 import する（VrTour.tsx）。
 *
 * - 写真は SphereGeometry を scale(-1, 1, 1) した球の内側に貼る。卓名・演出ピン・地点の矢印は
 *   HTML ではなく CanvasTexture のスプライトで描く（没入表示は DOM を描かないため）。利用者の入力
 *   （卓名・ゲスト名・ピンの名前）は canvas に文字として描くだけで、HTML には入れない。
 * - 地点の移動は、矢印を XR コントローラーの select（Quest のトリガー、Vision Pro の視線＋つまむ）で選ぶ。
 *   ゴーグルの外（PC の確認用）ではマウスのクリックで、同じ当たり判定（pickLink）を通す。
 * - 照明の切り替え・ピンの編集は出さない（見るだけ）。
 *
 * 表示の向きは地点を移っても変えない（worldRotationY）。初めに開いた向きの高砂が、移った先でも同じ方向にある。
 */
import {
  BufferGeometry,
  CanvasTexture,
  Group,
  Line,
  LineBasicMaterial,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  SRGBColorSpace,
  Scene,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  TextureLoader,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Texture,
} from 'three';

import type { PanoramaTourData } from '@/lib/d1/panoramas';
import { pickVariant, type PanoramaVariant } from '@/lib/panorama';
import {
  pickLink,
  sphereDirection,
  vrOverlay,
  worldRotationY,
  type VrItems,
  type VrLabel,
} from '@/lib/vrTour';

/** 写真の球の半径（m） */
const SPHERE_R = 50;
/** 名札・矢印を置く距離（m）。写真の球より手前に置き、球に隠れないようにする */
const LABEL_R = 8;
/** canvas の 1m あたりの画素。名札の名前（44px）は 8m 先で約0.3m、見込む角で約2度になる */
const PX_PER_M = 150;
const FONT = '"Hiragino Sans", "Noto Sans JP", "Yu Gothic", sans-serif';

export interface VrTourOptions {
  tour: PanoramaTourData;
  items: VrItems;
  startId: string;
  /** 初めに正面に見せる、表示の向き（会場図の向き） */
  startYaw: number;
  variant: PanoramaVariant;
  onMove: (panoramaId: string) => void;
}

/** 画面上の位置（試験用。PSV の .photoSphereViewer と同じく、描画先の要素に置く） */
export interface VrTourHandle {
  panoramaId: () => string;
  labels: () => { id: string; kind: VrLabel['kind']; title: string; x: number; y: number }[];
}

export interface VrTour {
  /** 求めた XR セッションで没入表示を始める。終わったら onEnd */
  enterXr: (session: XRSession, onEnd: () => void) => Promise<void>;
  dispose: () => void;
}

export type Painted = { canvas: HTMLCanvasElement; anchorX: number; anchorY: number };

/** 角を丸めた四角 */
function roundRect(ctx: CanvasRenderingContext2D, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, r);
  ctx.fill();
}

/** canvas に描くもの。VR の名札（VrLabel）と、3Dで歩く画面（#440）の名札（WalkLabel）の共通部分 */
export type PaintLabel = { title: string; lines: string[] } & (
  { kind: 'takasago' | 'table' | 'link' } | { kind: 'pin'; mark: string }
);

/**
 * 名札・ピン・矢印を canvas に描く。anchorX・anchorY は写真上の点に合わせるスプライトの位置（左下 0）。
 * 3Dで歩く画面（#440）も同じ見た目にするため、この関数を使う
 */
export function paint(label: PaintLabel): Painted {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const titleFont = `bold 44px ${FONT}`;
  const lineFont = `34px ${FONT}`;
  const pad = 18;
  if (label.kind === 'link') {
    ctx.font = titleFont;
    const w = Math.ceil(ctx.measureText(label.title).width) + pad * 2 + 64;
    canvas.width = w;
    canvas.height = 88;
    ctx.fillStyle = 'rgba(122, 70, 85, 0.92)';
    roundRect(ctx, w, 88, 44);
    // 進む向きの印（上向きの三角）。字形に頼らず図形で描く
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(pad + 24, 20);
    ctx.lineTo(pad + 48, 66);
    ctx.lineTo(pad, 66);
    ctx.closePath();
    ctx.fill();
    ctx.font = titleFont;
    ctx.textBaseline = 'middle';
    ctx.fillText(label.title, pad + 64, 46);
    return { canvas, anchorX: 0.5, anchorY: 0.5 };
  }
  const mark = label.kind === 'pin' ? label.mark : null;
  const markW = mark ? 72 : 0;
  ctx.font = titleFont;
  let textW = ctx.measureText(label.title).width;
  ctx.font = lineFont;
  for (const line of label.lines) textW = Math.max(textW, ctx.measureText(line).width);
  const w = Math.ceil(Math.min(textW, 900)) + pad * 2 + markW;
  const h = pad * 2 + 52 + label.lines.length * 44;
  canvas.width = w;
  canvas.height = h;
  const takasago = label.kind === 'takasago';
  ctx.fillStyle = takasago ? '#72243e' : 'rgba(255, 255, 255, 0.92)';
  roundRect(ctx, w, h, 16);
  if (mark) {
    ctx.fillStyle = '#7a4655';
    ctx.beginPath();
    ctx.arc(pad + 28, pad + 26, 28, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = `bold 34px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(mark, pad + 28, pad + 28);
    ctx.textAlign = 'start';
  }
  ctx.textBaseline = 'top';
  ctx.font = titleFont;
  ctx.fillStyle = takasago ? '#fff' : '#72243e';
  ctx.fillText(label.title, pad + markW, pad, 900);
  ctx.font = lineFont;
  ctx.fillStyle = '#2c2c2a';
  label.lines.forEach((line, i) => ctx.fillText(line, pad + markW, pad + 56 + i * 44, 900));
  // 卓・高砂は名札の下端を、ピンは印の中心を写真上の点に合わせる（360度ビューと同じ）
  return mark
    ? { canvas, anchorX: (pad + 28) / w, anchorY: 1 - (pad + 26) / h }
    : { canvas, anchorX: 0.5, anchorY: 0 };
}

export function createVrTour(host: HTMLElement, options: VrTourOptions): VrTour {
  const { tour, items } = options;
  const byId = new Map(tour.panoramas.map((p) => [p.id, p]));
  const renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.xr.enabled = true;
  // 写真は頭の位置を中心に見るので、床の高さは要らない（local-floor は対応しない端末がある）
  renderer.xr.setReferenceSpaceType('local');
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.touchAction = 'none';
  host.append(renderer.domElement);

  const scene = new Scene();
  const camera = new PerspectiveCamera(75, host.clientWidth / host.clientHeight, 0.1, 200);
  camera.rotation.order = 'YXZ';
  const world = new Group();
  scene.add(world);
  const sphereGeometry = new SphereGeometry(SPHERE_R, 64, 32);
  sphereGeometry.scale(-1, 1, 1);
  const sphereMaterial = new MeshBasicMaterial({ color: 0x000000 });
  world.add(new Mesh(sphereGeometry, sphereMaterial));
  const overlay = new Group();
  world.add(overlay);

  let current = options.startId;
  let labels: VrLabel[] = [];
  let loading = 0;
  const loader = new TextureLoader();

  const clearOverlay = () => {
    for (const child of [...overlay.children]) {
      overlay.remove(child);
      if (child instanceof Sprite) {
        child.material.map?.dispose();
        child.material.dispose();
      } else if (child instanceof Line) {
        child.geometry.dispose();
        (child.material as LineBasicMaterial).dispose();
      }
    }
  };

  const at = (direction: { yaw: number; pitch: number }, r: number) => {
    const d = sphereDirection(direction);
    return new Vector3(d.x * r, d.y * r, d.z * r);
  };

  /** 地点の向き・重ねるものに切り替える */
  const place = (panoramaId: string) => {
    const panorama = byId.get(panoramaId)!;
    current = panoramaId;
    world.rotation.y = worldRotationY(panorama.yawOffset, options.startYaw);
    clearOverlay();
    const built = vrOverlay(tour, panoramaId, items);
    labels = built.labels;
    for (const route of built.routes) {
      const line = new Line(
        new BufferGeometry().setFromPoints(route.points.map((p) => at(p, LABEL_R * 1.02))),
        new LineBasicMaterial({ color: 0x7a4655, depthTest: false, transparent: true }),
      );
      line.renderOrder = 1;
      overlay.add(line);
    }
    // 遠いものから描き、近いものを上に重ねる
    const order = [...labels].sort((a, b) => b.distanceM - a.distanceM);
    order.forEach((label, i) => {
      const { canvas, anchorX, anchorY } = paint(label);
      const texture = new CanvasTexture(canvas);
      texture.colorSpace = SRGBColorSpace;
      const sprite = new Sprite(
        new SpriteMaterial({ map: texture, depthTest: false, transparent: true }),
      );
      sprite.center.set(anchorX, anchorY);
      sprite.scale.set(canvas.width / PX_PER_M, canvas.height / PX_PER_M, 1);
      sprite.position.copy(at(label, LABEL_R));
      sprite.renderOrder = 2 + i;
      sprite.name = label.id;
      overlay.add(sprite);
    });
    options.onMove(panoramaId);
  };

  /**
   * 地点を見せる。移るときは写真を読み終えてから向き・重ねるものを切り替え、読めなければ今の地点に
   * とどまる（前の写真に移った先の印が重ならないように）。初めの地点は写真を待たずに印を出す。
   */
  const show = (panoramaId: string, first = false) => {
    const panorama = byId.get(panoramaId);
    if (!panorama) return;
    if (first) place(panoramaId);
    // 写真は照明を選び直さず、開いたときの照明（その地点に無ければ地点の最初の写真）で見せる
    const variant = pickVariant(
      panorama.photos.map((f) => f.variant),
      options.variant,
    );
    const url = panorama.photos.find((f) => f.variant === variant)?.imageUrl ?? panorama.imageUrl;
    const ticket = ++loading;
    loader.load(
      url,
      (texture: Texture) => {
        if (ticket !== loading || disposed) {
          texture.dispose();
          return;
        }
        texture.colorSpace = SRGBColorSpace;
        sphereMaterial.map?.dispose();
        sphereMaterial.map = texture;
        sphereMaterial.color.set(0xffffff);
        sphereMaterial.needsUpdate = true;
        if (!first) place(panoramaId);
      },
      undefined,
      (error) => console.error('[VrTour] 写真を読み込めませんでした', error),
    );
  };

  /** 指した方向（scene の向き）で矢印を選び、その地点へ移る */
  const inverse = new Quaternion();
  const select = (direction: Vector3) => {
    inverse.copy(world.quaternion).invert();
    const local = direction.clone().applyQuaternion(inverse);
    const link = pickLink(labels, local);
    if (link) show(link.targetId);
  };

  // XR コントローラー。指している向きを細い線で見せる
  const rotation = new Matrix4();
  for (const index of [0, 1]) {
    const controller = renderer.xr.getController(index);
    const ray = new Line(
      new BufferGeometry().setFromPoints([new Vector3(0, 0, 0), new Vector3(0, 0, -3)]),
      new LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 }),
    );
    controller.add(ray);
    controller.addEventListener('select', () => {
      rotation.extractRotation(controller.matrixWorld);
      select(new Vector3(0, 0, -1).applyMatrix4(rotation));
    });
    scene.add(controller);
  }

  // ゴーグルの外: ドラッグで見回し、動かさずに離したらクリックとして矢印を選ぶ
  const raycaster = new Raycaster();
  let drag: { x: number; y: number; moved: boolean } | null = null;
  const canvas = renderer.domElement;
  const onDown = (e: PointerEvent) => {
    drag = { x: e.clientX, y: e.clientY, moved: false };
    canvas.setPointerCapture?.(e.pointerId);
  };
  const onMovePointer = (e: PointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag = { x: e.clientX, y: e.clientY, moved: true };
    const k = MathUtils.degToRad(camera.fov) / canvas.clientHeight;
    camera.rotation.y += dx * k;
    camera.rotation.x = MathUtils.clamp(camera.rotation.x + dy * k, -1.4, 1.4);
  };
  const onUp = (e: PointerEvent) => {
    const click = drag && !drag.moved;
    drag = null;
    if (!click || renderer.xr.isPresenting) return;
    const rect = canvas.getBoundingClientRect();
    raycaster.setFromCamera(
      new Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      ),
      camera,
    );
    select(raycaster.ray.direction);
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMovePointer);
  canvas.addEventListener('pointerup', onUp);

  const resize = new ResizeObserver(() => {
    if (renderer.xr.isPresenting || host.clientWidth === 0) return;
    camera.aspect = host.clientWidth / host.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(host.clientWidth, host.clientHeight);
  });
  resize.observe(host);

  // 写真を頭の位置に合わせる（ゴーグルで頭を動かしても、写真の中心から見ている状態を保つ）
  renderer.setAnimationLoop(() => {
    world.position.setFromMatrixPosition(camera.matrixWorld);
    renderer.render(scene, camera);
  });

  const handle: VrTourHandle = {
    panoramaId: () => current,
    labels: () =>
      overlay.children.flatMap((child) => {
        const label = labels.find((l) => l.id === child.name);
        if (!label || !(child instanceof Sprite)) return [];
        // 矢印は中心、名札は下端が写真上の点。画面の外（後ろ）は出さない
        const p = child.getWorldPosition(new Vector3()).project(camera);
        if (p.z > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1) return [];
        return [
          {
            id: label.id,
            kind: label.kind,
            title: label.title,
            x: ((p.x + 1) / 2) * canvas.clientWidth,
            y: ((1 - p.y) / 2) * canvas.clientHeight,
          },
        ];
      }),
  };
  Object.assign(host, { vrTour: handle });

  let disposed = false;
  let session: XRSession | null = null;
  show(options.startId, true);

  return {
    enterXr: async (xrSession, onEnd) => {
      session = xrSession;
      xrSession.addEventListener('end', () => {
        session = null;
        if (!disposed) onEnd();
      });
      await renderer.xr.setSession(xrSession);
    },
    dispose: () => {
      disposed = true;
      session?.end().catch(() => {});
      renderer.setAnimationLoop(null);
      resize.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMovePointer);
      canvas.removeEventListener('pointerup', onUp);
      clearOverlay();
      sphereMaterial.map?.dispose();
      sphereMaterial.dispose();
      sphereGeometry.dispose();
      renderer.dispose();
      canvas.remove();
      Reflect.deleteProperty(host, 'vrTour');
    },
  };
}
