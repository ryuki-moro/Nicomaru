import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requirePageUser, listHallPanoramas } = vi.hoisted(() => ({
  requirePageUser: vi.fn(),
  listHallPanoramas: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({ requirePageUser }));
vi.mock('@/lib/d1/runtime', () => ({ localDB: async () => ({}) }));
vi.mock('@/lib/d1/panoramas', () => ({ listHallPanoramas }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
  redirect: () => {
    throw new Error('REDIRECT');
  },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import HallPanoramasPage from '@/app/(staff)/venues/[venueId]/halls/[hallId]/page';

const VENUE_ID = '00000000-0000-4000-8000-000000000001';
const HALL_ID = '00000000-0000-4000-8000-000000000002';

const SAMPLE_DATA = {
  hall: {
    id: HALL_ID,
    name: 'ローズホール',
    hallShape: 'tall' as const,
    widthM: 10,
    depthM: 16,
    takasagoX: 0.5,
    takasagoY: 0.05,
    splat: null,
  },
  panoramas: [
    {
      id: '00000000-0000-4000-8000-000000000011',
      x: 0.5,
      y: 0.3,
      heightM: 1.5,
      yawOffset: 0,
      capturedAt: null,
      active: true,
      photos: [
        {
          variant: 'normal' as const,
          sizeBytes: 1024 * 1024,
          imageUrl: `/api/halls/${HALL_ID}/panoramas/p1/image?variant=normal`,
        },
      ],
      imageUrl: `/api/halls/${HALL_ID}/panoramas/p1/image?variant=normal`,
    },
  ],
  links: [],
  usedBytes: 3.7 * 1024 * 1024,
};

function breadcrumbLabels(html: string): string[] {
  const nav = html.match(/<nav aria-label="パンくず">[\s\S]*?<\/nav>/)?.[0] ?? '';
  return [...nav.matchAll(/<(?:a [^>]*|span aria-current="page"[^>]*)>([^<]+)<\/(?:a|span)>/g)].map(
    (m) => m[1],
  );
}

beforeEach(() => {
  listHallPanoramas.mockResolvedValue(SAMPLE_DATA);
});

describe('会場の360度写真管理（#452）', () => {
  it('プランナーと式場管理者のパンくずは「ダッシュボード / 会場 / ホール名」になる', async () => {
    for (const role of ['planner', 'admin'] as const) {
      requirePageUser.mockResolvedValue({ id: role, role });
      const html = renderToStaticMarkup(
        await HallPanoramasPage({
          params: Promise.resolve({ venueId: VENUE_ID, hallId: HALL_ID }),
        }),
      );
      expect(breadcrumbLabels(html)).toEqual(['ダッシュボード', '会場', 'ローズホール']);
      expect(html).not.toContain('案件一覧');
    }
  });

  it('system_admin のパンくずは式場一覧・式場を経由する', async () => {
    requirePageUser.mockResolvedValue({ id: 'sys', role: 'system_admin' });
    const html = renderToStaticMarkup(
      await HallPanoramasPage({ params: Promise.resolve({ venueId: VENUE_ID, hallId: HALL_ID }) }),
    );
    expect(breadcrumbLabels(html)).toEqual([
      'ダッシュボード',
      '式場一覧',
      '式場',
      '会場',
      'ローズホール',
    ]);
  });

  it('写真登録の本文は平易な表現にし、技術仕様は折りたたみへ移す', async () => {
    requirePageUser.mockResolvedValue({ id: 'planner', role: 'planner' });
    const html = renderToStaticMarkup(
      await HallPanoramasPage({ params: Promise.resolve({ venueId: VENUE_ID, hallId: HALL_ID }) }),
    );
    const uploadSection =
      html.match(/<section[^>]*aria-labelledby="pano-upload"[\s\S]*?<\/section>/)?.[0] ?? '';
    const beforeDetails = uploadSection.split('<details')[0];
    expect(beforeDetails).toContain('360度カメラで撮影した写真を選んで登録します');
    expect(beforeDetails).not.toContain('正距円筒');
    expect(beforeDetails).not.toContain('6144px');
    expect(beforeDetails).not.toContain('WebP');

    const details = uploadSection.match(/<details[\s\S]*?<\/details>/)?.[0] ?? '';
    expect(details).toContain(
      '<summary class="min-h-11 cursor-pointer py-3">対応形式と詳しい仕様</summary>',
    );
    expect(details).not.toContain('<details open');
    expect(details).toContain('正距円筒');
    expect(details).toContain('6144px');
    expect(details).toContain('WebP');
  });

  it('PC幅（lg以上）で会場図と選択中の地点設定が2カラムで並ぶ', async () => {
    requirePageUser.mockResolvedValue({ id: 'planner', role: 'planner' });
    const html = renderToStaticMarkup(
      await HallPanoramasPage({ params: Promise.resolve({ venueId: VENUE_ID, hallId: HALL_ID }) }),
    );
    const mapSection =
      html.match(/<section[^>]*aria-labelledby="pano-map"[\s\S]*?<\/section>/)?.[0] ?? '';
    expect(mapSection).toContain('lg:grid lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)]');
    expect(mapSection).toContain('aria-label="会場図（縦型）"');
    expect(mapSection).toContain('aria-label="地点1の設定"');
  });
});
