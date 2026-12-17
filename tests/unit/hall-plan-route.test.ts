import { POST } from '@/app/api/venues/[venueId]/halls/read-plan/route';
import { DEMO_HALL_PLAN } from '@/lib/ai/hallPlan';
import { forbidden } from '@/lib/errors';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  localDB: vi.fn(),
  workersAi: vi.fn(),
  listVenueHalls: vi.fn(),
  demoLogin: vi.fn(),
}));
vi.mock('@/lib/auth/session', () => ({ requireRole: mocks.requireRole }));
vi.mock('@/lib/d1/runtime', () => ({ localDB: mocks.localDB, workersAi: mocks.workersAi }));
vi.mock('@/lib/d1/halls', () => ({ listVenueHalls: mocks.listVenueHalls }));
vi.mock('@/lib/d1/mode', () => ({ demoLogin: mocks.demoLogin }));

const ORIGIN = 'http://127.0.0.1:3104';
const VENUE_ID = '11111111-1111-4111-8111-111111111111';
const planner = { id: 'planner-1', role: 'planner' };
const db = {};

const read = () =>
  POST(
    new Request(`${ORIGIN}/api/venues/${VENUE_ID}/halls/read-plan`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ image: 'data:image/jpeg;base64,/9j/4AAQ' }),
    }),
    { params: Promise.resolve({ venueId: VENUE_ID }) },
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('APP_BASE_URL', ORIGIN);
  mocks.requireRole.mockResolvedValue(planner);
  mocks.localDB.mockResolvedValue(db);
  mocks.listVenueHalls.mockResolvedValue({ venue: { id: VENUE_ID, name: '式場' }, halls: [] });
  mocks.demoLogin.mockReturnValue(false);
});

describe('POST /api/venues/{venueId}/halls/read-plan', () => {
  it('扱えない式場は 403 で、AI を呼ばない', async () => {
    mocks.listVenueHalls.mockRejectedValue(forbidden());
    const ai = { run: vi.fn() };
    mocks.workersAi.mockResolvedValue(ai);
    expect((await read()).status).toBe(403);
    expect(mocks.listVenueHalls).toHaveBeenCalledWith(db, planner, VENUE_ID);
    expect(ai.run).not.toHaveBeenCalled();
  });

  it('Workers AI があれば読み取り結果を返す', async () => {
    mocks.workersAi.mockResolvedValue({
      run: async () => ({
        response: { horizontalDimension: '20m', verticalDimension: '15m', takasagoSide: 'top' },
      }),
    });
    const r = await read();
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ widthM: 20, depthM: 15, name: null });
  });

  it('Workers AI が無ければ、デモでは決まった結果、それ以外は 503', async () => {
    mocks.workersAi.mockResolvedValue(undefined);
    mocks.demoLogin.mockReturnValue(true);
    expect(await (await read()).json()).toEqual(DEMO_HALL_PLAN);
    mocks.demoLogin.mockReturnValue(false);
    expect((await read()).status).toBe(503);
  });

  it('読み取りに失敗したら 503', async () => {
    mocks.workersAi.mockResolvedValue({ run: async () => ({ response: '' }) });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = await read();
    expect(r.status).toBe(503);
    expect((await r.json()).error.message).toContain('図面を読み取れませんでした');
  });
});
