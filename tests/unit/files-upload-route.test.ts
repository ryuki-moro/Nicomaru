import { POST } from '@/app/api/files/upload/route';
import { notFound } from '@/lib/errors';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  localDB: vi.fn(),
  localFiles: vi.fn(),
  taskRow: vi.fn(),
  uploadFile: vi.fn(),
}));
vi.mock('@/lib/auth/session', () => ({ requireRole: mocks.requireRole }));
vi.mock('@/lib/d1/runtime', () => ({ localDB: mocks.localDB, localFiles: mocks.localFiles }));
vi.mock('@/lib/d1/tasks', () => ({ taskRow: mocks.taskRow }));
vi.mock('@/lib/d1/files', () => ({ uploadFile: mocks.uploadFile }));

const ORIGIN = 'http://127.0.0.1:3104';
const TASK_ID = '11111111-1111-4111-8111-111111111111';
const couple = { id: 'couple-1', role: 'couple' };
const db = {};
const files = {};
const task = {
  id: TASK_ID,
  case_id: '22222222-2222-4222-8222-222222222222',
  submission_format: 'file',
  allowed_file_types: ['png'],
  status: 'not_started',
};

const upload = (taskId: string) => {
  const form = new FormData();
  form.set('taskId', taskId);
  form.set('file', new File([new Uint8Array([1, 2, 3])], 'seat.png', { type: 'image/png' }));
  return new Request(`${ORIGIN}/api/files/upload`, {
    method: 'POST',
    headers: { origin: ORIGIN },
    body: form,
  });
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('APP_BASE_URL', ORIGIN);
  mocks.requireRole.mockResolvedValue(couple);
  mocks.localDB.mockResolvedValue(db);
  mocks.localFiles.mockResolvedValue(files);
  mocks.taskRow.mockResolvedValue(task);
  mocks.uploadFile.mockResolvedValue({ id: 'file-1' });
});

describe('POST /api/files/upload', () => {
  it('taskId が UUID でなければ 400（項目名 taskId）でやることを読まない', async () => {
    const r = await POST(upload('not-a-uuid'));
    expect(r.status).toBe(400);
    const body = await r.json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details).toEqual([
      { field: 'taskId', reason: 'やることを特定できませんでした' },
    ]);
    expect(mocks.taskRow).not.toHaveBeenCalled();
  });

  it('存在しない（見えない）UUID なら 404', async () => {
    mocks.taskRow.mockRejectedValue(notFound());
    const r = await POST(upload(TASK_ID));
    expect(r.status).toBe(404);
    expect(mocks.uploadFile).not.toHaveBeenCalled();
  });

  it('正常な提出は 201 で保存結果を返す', async () => {
    const r = await POST(upload(TASK_ID));
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({ id: 'file-1' });
    expect(mocks.taskRow).toHaveBeenCalledWith(db, couple, TASK_ID);
    expect(mocks.uploadFile).toHaveBeenCalledWith(
      db,
      files,
      couple,
      TASK_ID,
      expect.any(File),
      expect.any(ArrayBuffer),
    );
  });

  it('CSVファイルは受け付けない（400）', async () => {
    const form = new FormData();
    form.set('taskId', TASK_ID);
    form.set('file', new File(['name\nテスト\n'], 'guests.csv', { type: 'text/csv' }));
    const r = await POST(
      new Request(`${ORIGIN}/api/files/upload`, {
        method: 'POST',
        headers: { origin: ORIGIN },
        body: form,
      }),
    );
    expect(r.status).toBe(400);
    expect(mocks.uploadFile).not.toHaveBeenCalled();
  });
});
