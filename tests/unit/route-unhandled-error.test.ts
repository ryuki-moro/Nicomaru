import { afterEach, describe, expect, it, vi } from 'vitest';

import { route } from '@/lib/api/route';
import { ApiError } from '@/lib/errors';

// 想定外の例外で 500 を返し、経路名・メソッド・種別名だけを1行のJSONで残すことを確かめる（#642）。
afterEach(() => {
  vi.restoreAllMocks();
});

const CASE_ID = '63382846-954f-4bad-b173-82348d8c5b1a';
const EMAIL = 'secret@example.test';
const URL_WITH_PII = `https://app.example.test/api/cases/${CASE_ID}?email=${EMAIL}`;

class DatabaseFailure extends Error {
  override name = 'DatabaseFailure';
}

function errorLogs(spy: { mock: { calls: unknown[][] } }) {
  return spy.mock.calls.map((args) => args.map(String).join(' '));
}

describe('route() の想定外例外ログ', () => {
  it('500 を返し、経路名・メソッド・種別名の1行JSONを1回だけ出す', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const handler = route(async () => {
      throw new DatabaseFailure(`${EMAIL} の行 ${CASE_ID} で制約違反`);
    });

    const response = await handler(new Request(URL_WITH_PII));

    expect(response.status).toBe(500);
    expect(error).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(error.mock.calls[0][0]))).toEqual({
      event: 'api_unhandled_error',
      route: '/api/cases/[caseId]',
      method: 'GET',
      errorName: 'DatabaseFailure',
    });
  });

  it('例外本文・URL・クエリ・ID・メールアドレスをログに含めない', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const handler = route(async () => {
      throw new Error(`${EMAIL} の行 ${CASE_ID} で制約違反`);
    });

    await handler(new Request(URL_WITH_PII));

    const logged = errorLogs(error).join('\n');
    for (const secret of [EMAIL, CASE_ID, '制約違反', 'app.example.test', '?email=']) {
      expect(logged).not.toContain(secret);
    }
  });

  it('name に本文を詰めた例外や Error 以外の値は種別名を伏せる', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const disguised = new Error('x');
    disguised.name = `Failure for ${EMAIL}`;

    await route(async () => {
      throw disguised;
    })(new Request(URL_WITH_PII));
    await route(async () => {
      throw `${EMAIL}`;
    })(new Request(URL_WITH_PII));

    const names = error.mock.calls.map((args) => JSON.parse(String(args[0])).errorName);
    expect(names).toEqual(['Error', 'NonError']);
    expect(errorLogs(error).join('\n')).not.toContain(EMAIL);
  });

  it('ApiError は想定内なのでこのログを出さない', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await route(async () => {
      throw new ApiError('NOT_FOUND');
    })(new Request(URL_WITH_PII));

    expect(response.status).toBe(404);
    expect(error).not.toHaveBeenCalled();
  });
});
