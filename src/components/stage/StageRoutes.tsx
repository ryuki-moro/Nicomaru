/**
 * 会場図に重ねる入場ルートの線（#417）。HallMap の underlay に渡す。
 * 会場図いっぱいの 0〜100 の座標で描き、線の太さは会場図の大きさによらず一定にする。
 */
import type { StagePin } from '@/lib/stage';

export function StageRoutes({
  pins,
  selectedId,
}: {
  pins: StagePin[];
  selectedId?: string | null;
}) {
  const routes = pins.filter((p) => p.path);
  if (routes.length === 0) return null;
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
    >
      {routes.map((p) => (
        <polyline
          key={p.id}
          points={p.path!.map(([x, y]) => `${x * 100},${y * 100}`).join(' ')}
          fill="none"
          stroke={p.id === selectedId ? '#B53B65' : '#993556'}
          strokeWidth={p.id === selectedId ? 4 : 3}
          strokeDasharray="8 5"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  );
}
