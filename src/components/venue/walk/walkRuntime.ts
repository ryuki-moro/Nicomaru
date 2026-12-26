/**
 * 会場を3Dで歩く試験表示（#440）の描画。three.js に Spark（@sparkjsdev/spark）の SplatMesh を足して
 * 会場の Gaussian splat を出し、同じシーンに卓名・高砂・演出ピン・入場ルートを置く。
 * three と Spark は大きいので、この file は「3Dで歩く（試験）」を押したときだけ動的 import する（WalkTour.tsx）。
 *
 * - splat は会場図に合わせた置き方（#965）で、会場図の座標を three に直したもの（src/lib/walkTour.ts の hallToWorld）に重ねる。
 * - 名札は VR（#438）と同じく CanvasTexture のスプライト。利用者の入力（卓名・ゲスト名・ピンの名前）は
 *   canvas に文字として描くだけで、HTML には入れない。
 * - 歩き方: PC はドラッグで見回し、WASD・矢印キーで歩く。スマホは片指で見回し、二本指を置いている間は前へ進む
 *   （画面のボタンでも前後に進める）。目の高さは WALK_EYE_M、会場の外へは出ない（clampToHall）。
 * - 描画の DPR は既定で WALK_MAX_DPR（2）まで（#439 の計測）。
 */
import { SparkRenderer, SplatMesh } from '@sparkjsdev/spark';
import {
  BufferGeometry,
  CanvasTexture,
  Line,
  LineBasicMaterial,
  MathUtils,
  PerspectiveCamera,
  SRGBColorSpace,
  Scene,
  Sprite,
  SpriteMaterial,
  Vector3,
  WebGLRenderer,
} from 'three';

import { paint } from '@/components/venue/vr/vrRuntime';
import type { PanoramaHall } from '@/lib/d1/panoramas';
import type { SplatAlignment } from '@/lib/splatAlign';
import type { VrItems } from '@/lib/vrTour';
import {
  WALK_MAX_DPR,
  createFpsMeter,
  walkFovDeg,
  walkLabelScale,
  walkOverlay,
  walkStep,
  worldToHall,
  type Vec3,
  type WalkLabel,
} from '@/lib/walkTour';

import { placeSplat } from './placeSplat';

/** canvas の 1m あたりの画素。名札の名前（44px）は高さ約0.18m */
const PX_PER_M = 250;
/** 見上げ・見下ろしの上限（ラジアン、約80度） */
const PITCH_LIMIT = 1.4;
/** キーで向きを変える速さ（ラジアン/秒） */
const TURN_SPEED = 1.6;

export interface WalkTourOptions {
  hall: PanoramaHall;
  splatUrl: string;
  /** 会場図に合わせた置き方（#965）。null なら元の座標のまま */
  alignment: SplatAlignment | null;
  items: VrItems;
  start: { position: Vec3; yaw: number };
  /** DPR の上限。省くと WALK_MAX_DPR */
  maxDpr?: number;
  /** 読み込みの進み具合（0〜1。大きさが分からなければ null） */
  onProgress: (ratio: number | null) => void;
  onLoad: () => void;
  onError: (error: unknown) => void;
  /** 1秒ごとの fps（デバッグ表示時のみ指定） */
  onFps?: (fps: number) => void;
}

/** 試験用（PSV の .photoSphereViewer・VR の vrTour と同じく、描画先の要素に置く） */
export interface WalkTourHandle {
  loaded: () => boolean;
  /** 今の位置（three の座標）と会場図の座標、向き */
  pose: () => { position: Vec3; hall: { x: number; y: number }; yaw: number; pitch: number };
  /** 画面に見えている名札（画面上の位置つき） */
  labels: () => { id: string; kind: WalkLabel['kind']; title: string; x: number; y: number }[];
  pixelRatio: () => number;
}

export interface WalkTour {
  /** 画面のボタンで前（+1）・後ろ（−1）に進む。0 で止まる */
  setButton: (forward: number) => void;
  /** 画面のボタンで左（+1）・右（−1）を向く。0 で止まる */
  setTurn: (turn: number) => void;
  /** 描画に使っている DPR（fps の表示に添える） */
  pixelRatio: number;
  dispose: () => void;
}

/** 歩くキー。前・後ろ・左・右（横歩き）・左回り・右回り */
const KEYS: Record<string, 'forward' | 'back' | 'left' | 'right' | 'turnLeft' | 'turnRight'> = {
  KeyW: 'forward',
  ArrowUp: 'forward',
  KeyS: 'back',
  ArrowDown: 'back',
  KeyA: 'left',
  KeyD: 'right',
  ArrowLeft: 'turnLeft',
  ArrowRight: 'turnRight',
};

export function createWalkTour(host: HTMLElement, options: WalkTourOptions): WalkTour {
  const { hall } = options;
  // splat は自前で半透明を重ねるので、MSAA は使わない（Spark の推奨）
  const renderer = new WebGLRenderer({ antialias: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, options.maxDpr ?? WALK_MAX_DPR));
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.setClearColor(0x1a1416);
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.touchAction = 'none';
  host.append(renderer.domElement);

  const scene = new Scene();
  const aspect = host.clientWidth / host.clientHeight;
  const camera = new PerspectiveCamera(walkFovDeg(aspect), aspect, 0.05, 100);
  camera.rotation.order = 'YXZ';
  camera.position.set(options.start.position.x, options.start.position.y, options.start.position.z);
  camera.rotation.y = options.start.yaw;

  const spark = new SparkRenderer({ renderer });
  scene.add(spark);
  let loaded = false;
  let disposed = false;
  const splat = new SplatMesh({
    url: options.splatUrl,
    onProgress: (event) => {
      if (!disposed)
        options.onProgress(
          event.lengthComputable && event.total > 0 ? event.loaded / event.total : null,
        );
    },
  });
  splat.initialized
    .then(() => {
      if (disposed) return;
      loaded = true;
      options.onLoad();
    })
    .catch((error: unknown) => {
      if (!disposed) options.onError(error);
    });
  placeSplat(splat, options.alignment);
  scene.add(splat);

  // 卓名・高砂・演出ピン・入場ルート。splat より後に、奥行きを見ずに描く（splat に隠れないように）
  const overlay = walkOverlay(hall, options.items);
  const disposables: { dispose: () => void }[] = [];
  for (const route of overlay.routes) {
    const geometry = new BufferGeometry().setFromPoints(
      route.points.map((p) => new Vector3(p.x, p.y, p.z)),
    );
    const material = new LineBasicMaterial({
      color: 0x7a4655,
      depthTest: false,
      transparent: true,
    });
    const line = new Line(geometry, material);
    line.renderOrder = 10;
    scene.add(line);
    disposables.push(geometry, material);
  }
  const sprites: { sprite: Sprite; label: WalkLabel; w: number; h: number }[] = [];
  for (const label of overlay.labels) {
    const { canvas, anchorX, anchorY } = paint(label);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    const material = new SpriteMaterial({ map: texture, depthTest: false, transparent: true });
    const sprite = new Sprite(material);
    sprite.center.set(anchorX, anchorY);
    sprite.position.set(label.position.x, label.position.y, label.position.z);
    sprite.renderOrder = 11;
    sprite.name = label.id;
    scene.add(sprite);
    sprites.push({ sprite, label, w: canvas.width / PX_PER_M, h: canvas.height / PX_PER_M });
    disposables.push(texture, material);
  }
  const cameraForward = new Vector3();
  const toSprite = new Vector3();
  /** 遠いものから描き、近いものを上に重ねる。近距離・視界端の名札は表示サイズの上限に収める */
  const placeLabels = () => {
    camera.updateMatrixWorld();
    camera.getWorldDirection(cameraForward);
    const viewport = { fovDeg: camera.fov, aspect: camera.aspect };
    const measured = sprites.map(({ sprite, w, h }) => {
      const depthM = toSprite.subVectors(sprite.position, camera.position).dot(cameraForward);
      const k = walkLabelScale({ width: w, height: h }, depthM, viewport);
      sprite.scale.set(w * k, h * k, 1);
      return { sprite, depthM };
    });
    measured.sort((a, b) => b.depthM - a.depthM);
    measured.forEach(({ sprite }, i) => (sprite.renderOrder = 11 + i));
  };

  // 入力
  const held = new Set<(typeof KEYS)[string]>();
  let button = 0;
  let turnButton = 0;
  const canvas = renderer.domElement;
  const doc = host.ownerDocument;
  const onKeyDown = (e: KeyboardEvent) => {
    const key = KEYS[e.code];
    // 入力欄（fps の切り替えなど）にいるときは歩かない
    if (!key || (e.target instanceof HTMLElement && e.target.closest('input,select,textarea')))
      return;
    e.preventDefault();
    held.add(key);
  };
  const onKeyUp = (e: KeyboardEvent) => {
    const key = KEYS[e.code];
    if (key) held.delete(key);
  };
  const onBlur = () => held.clear();
  doc.addEventListener('keydown', onKeyDown);
  doc.addEventListener('keyup', onKeyUp);
  doc.defaultView?.addEventListener('blur', onBlur);

  // ドラッグ（片指）で見回す。二本指以上が触れている間は前へ進む
  const pointers = new Map<number, { x: number; y: number }>();
  const onDown = (e: PointerEvent) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.setPointerCapture?.(e.pointerId);
  };
  const onMovePointer = (e: PointerEvent) => {
    const last = pointers.get(e.pointerId);
    if (!last) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size !== 1) return;
    const k = MathUtils.degToRad(camera.fov) / Math.max(1, canvas.clientHeight);
    camera.rotation.y += (e.clientX - last.x) * k;
    camera.rotation.x = MathUtils.clamp(
      camera.rotation.x + (e.clientY - last.y) * k,
      -PITCH_LIMIT,
      PITCH_LIMIT,
    );
  };
  const onUp = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMovePointer);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);

  const resize = new ResizeObserver(() => {
    if (host.clientWidth === 0 || host.clientHeight === 0) return;
    camera.aspect = host.clientWidth / host.clientHeight;
    camera.fov = walkFovDeg(camera.aspect);
    camera.updateProjectionMatrix();
    renderer.setSize(host.clientWidth, host.clientHeight);
  });
  resize.observe(host);

  const fps = createFpsMeter();
  let last: number | null = null;
  renderer.setAnimationLoop((time: number) => {
    // 遅い端末（4fps 程度まで）でも歩く速さを保つ。タブを裏にしていた間の長い空きは切り詰める
    const seconds = last === null ? 0 : Math.min(0.25, (time - last) / 1000);
    last = time;
    const turn = MathUtils.clamp(
      (held.has('turnLeft') ? 1 : 0) - (held.has('turnRight') ? 1 : 0) + turnButton,
      -1,
      1,
    );
    camera.rotation.y += turn * TURN_SPEED * seconds;
    const forward =
      (held.has('forward') ? 1 : 0) -
      (held.has('back') ? 1 : 0) +
      button +
      (pointers.size >= 2 ? 1 : 0);
    const right = (held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0);
    const next = walkStep(
      camera.position,
      camera.rotation.y,
      { forward: MathUtils.clamp(forward, -1, 1), right },
      seconds,
      hall,
    );
    camera.position.set(next.x, next.y, next.z);
    placeLabels();
    renderer.render(scene, camera);
    if (options.onFps) {
      const measured = fps(time);
      if (measured !== null) options.onFps(measured);
    }
  });

  const handle: WalkTourHandle = {
    loaded: () => loaded,
    pose: () => ({
      position: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
      hall: worldToHall(camera.position, hall),
      yaw: camera.rotation.y,
      pitch: camera.rotation.x,
    }),
    labels: () =>
      sprites.flatMap(({ sprite, label }) => {
        const p = sprite.position.clone().project(camera);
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
    pixelRatio: () => renderer.getPixelRatio(),
  };
  Object.assign(host, { walkTour: handle });

  return {
    setButton: (forward) => {
      button = forward;
    },
    setTurn: (turn) => {
      turnButton = turn;
    },
    pixelRatio: renderer.getPixelRatio(),
    dispose: () => {
      disposed = true;
      renderer.setAnimationLoop(null);
      resize.disconnect();
      doc.removeEventListener('keydown', onKeyDown);
      doc.removeEventListener('keyup', onKeyUp);
      doc.defaultView?.removeEventListener('blur', onBlur);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMovePointer);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      for (const d of disposables) d.dispose();
      splat.dispose();
      spark.dispose();
      renderer.dispose();
      canvas.remove();
      Reflect.deleteProperty(host, 'walkTour');
    },
  };
}
