/**
 * #367 やること提出フォームのエラーを読み上げで分かるようにする。
 *   - 項目のエラーを aria-describedby／aria-invalid で入力欄に結び付ける（解消したら外れる）
 *   - 送信に失敗したら（ローカルのファイル検証を含む）上部の要約へフォーカスを移す
 *   - 正常な提出・一時保存は今までどおり
 */
import * as React from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ERROR_SUMMARY_ID, SubmitForm } from '@/app/(couple)/mypage/tasks/[taskId]/SubmitForm';

const { push, refresh } = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }) }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: vi.fn(),
}));

// SubmitForm の useState の並び（宣言順）
const STATE = {
  text: 0,
  selected: 1,
  comment: 2,
  file: 3,
  fileId: 4,
  savedFileName: 5,
  pendingFileName: 6,
  busy: 7,
  notice: 8,
  error: 9,
  fieldErrors: 10,
} as const;

let overrides: Partial<Record<number, unknown>> = {};
const setters: ReturnType<typeof vi.fn>[] = [];
const focused: string[] = [];

beforeEach(() => {
  overrides = {};
  setters.length = 0;
  focused.length = 0;
  vi.clearAllMocks();
  let index = 0;
  vi.mocked(React.useState).mockImplementation(((initial: unknown) => {
    const i = index++ % 11;
    const value =
      i in overrides ? overrides[i] : typeof initial === 'function' ? initial() : initial;
    const set = vi.fn();
    setters[i] = set;
    return [value, set];
  }) as unknown as typeof React.useState);
  vi.stubGlobal('document', {
    getElementById: (id: string) => ({ focus: () => focused.push(id) }),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

type Format = 'text' | 'select' | 'file' | 'none';
function props(submissionFormat: Format) {
  return {
    taskId: 'task-1',
    submissionFormat,
    choices: ['会場A', '会場B'],
    allowedFileTypes: ['csv' as const],
    defaultText: '',
    defaultSelected: '',
    defaultComment: '',
    defaultFileId: null,
    defaultFileName: null,
    submitLabel: '提出する',
    resubmission: false,
    canSaveDraft: true,
    backHref: '/mypage/tasks',
  };
}

function html(format: Format) {
  return renderToStaticMarkup(createElement(SubmitForm, props(format)));
}

/** フォームの onSubmit と「一時保存」の onClick を取り出す（描画せずに要素の木をたどる）。 */
function handlers(format: Format) {
  const tree = SubmitForm(props(format)) as React.ReactElement<{
    onSubmit: (event: { preventDefault: () => void }) => void;
  }>;
  return { submit: () => tree.props.onSubmit({ preventDefault: () => {} }) };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('項目エラーと入力欄の関連付け', () => {
  it('エラーが無いときは aria-invalid／aria-describedby を付けない', () => {
    const markup = html('text');
    expect(markup).not.toContain('aria-invalid');
    expect(markup).not.toContain('aria-describedby');
  });

  it('回答（テキスト）と補足のエラーを id で結び付ける', () => {
    overrides[STATE.error] = '入力内容を確認してください';
    overrides[STATE.fieldErrors] = { textValue: '回答を入力してください', comment: '長すぎます' };
    const markup = html('text');
    expect(markup).toMatch(
      /<textarea id="answer-text"[^>]*aria-invalid="true" aria-describedby="answer-text-error"/,
    );
    expect(markup).toContain(
      '<p id="answer-text-error" class="field-error">回答を入力してください</p>',
    );
    expect(markup).toMatch(
      /<textarea id="answer-comment"[^>]*aria-invalid="true" aria-describedby="answer-comment-error"/,
    );
    expect(markup).toContain('<p id="answer-comment-error" class="field-error">長すぎます</p>');
  });

  it('選択肢のエラーをすべてのラジオボタンに結び付ける', () => {
    overrides[STATE.fieldErrors] = { selectedValue: '選んでください' };
    const markup = html('select');
    const radios = markup.match(/<input id="answer-choice-\d"[^>]*>/g) ?? [];
    expect(radios).toHaveLength(2);
    for (const radio of radios) {
      expect(radio).toContain('aria-invalid="true"');
      expect(radio).toContain('aria-describedby="answer-choice-error"');
    }
    expect(markup).toContain('<p id="answer-choice-error" class="field-error">選んでください</p>');
  });

  it('添付のエラー（file／fileId）を添付欄に結び付け、要約では1件にまとめて欄へのリンクを出す', () => {
    overrides[STATE.error] = '添付ファイルを確認してください。';
    overrides[STATE.fieldErrors] = { file: 'csv のファイルを選んでください', fileId: '不明' };
    const markup = html('file');
    expect(markup).toMatch(
      /<input id="answer-file"[^>]*aria-invalid="true" aria-describedby="answer-file-error"/,
    );
    expect(markup).toContain('id="answer-file-error"');
    expect(markup).toContain(`<div id="${ERROR_SUMMARY_ID}" tabindex="-1"`);
    expect(markup.match(/href="#answer-file"/g)).toHaveLength(1);
    expect(markup).toContain('添付ファイル: csv のファイルを選んでください');
  });
});

describe('送信に失敗したとき', () => {
  it('ローカルのファイル検証エラーでも要約を出してフォーカスを移し、送信はしない', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    overrides[STATE.file] = new File(['x'], 'wrong.txt', { type: 'text/plain' });
    handlers('file').submit();
    await flush();
    expect(setters[STATE.error]).toHaveBeenLastCalledWith('添付ファイルを確認してください。');
    expect(setters[STATE.fieldErrors]).toHaveBeenLastCalledWith({
      file: 'csv のファイルを選んでください',
    });
    expect(focused).toEqual([ERROR_SUMMARY_ID]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('容量超過も同じく要約へフォーカスする', async () => {
    vi.stubGlobal('fetch', vi.fn());
    overrides[STATE.file] = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.csv');
    handlers('file').submit();
    await flush();
    expect(setters[STATE.fieldErrors]).toHaveBeenLastCalledWith({
      file: 'ファイルは1件5MBまでにしてください',
    });
    expect(focused).toEqual([ERROR_SUMMARY_ID]);
  });

  it('サーバーの項目エラーを各欄に配り、要約へフォーカスする', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: '入力内容を確認してください',
              details: [{ field: 'textValue', reason: '回答を入力してください' }],
            },
          },
          { status: 400 },
        ),
      ),
    );
    handlers('text').submit();
    await flush();
    expect(setters[STATE.error]).toHaveBeenLastCalledWith('入力内容を確認してください');
    expect(setters[STATE.fieldErrors]).toHaveBeenLastCalledWith({
      textValue: '回答を入力してください',
    });
    expect(focused).toEqual([ERROR_SUMMARY_ID]);
  });

  it('権限エラーで別画面へ移るときはフォーカスを動かさない', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { error: { code: 'FORBIDDEN', message: '権限がありません', details: [] } },
          { status: 403 },
        ),
      ),
    );
    handlers('text').submit();
    await flush();
    expect(push).toHaveBeenCalledWith('/error?code=403');
    expect(focused).toEqual([]);
  });
});

describe('正常な提出は今までどおり', () => {
  it('提出に成功したら一覧へ戻り、フォーカスは動かさない', async () => {
    const fetchMock = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    overrides[STATE.text] = '回答です';
    handlers('text').submit();
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/tasks/task-1/submit',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(push).toHaveBeenCalledWith(expect.stringContaining('/mypage/tasks'));
    expect(focused).toEqual([]);
  });
});
