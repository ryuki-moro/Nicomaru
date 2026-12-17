/**
 * #367 やること提出フォームのエラーを読み上げで分かるようにする。
 *   - 項目のエラーを aria-describedby／aria-invalid で入力欄に結び付ける（解消したら外れる）
 *   - 送信に失敗したら（ローカルのファイル検証を含む）上部の要約へフォーカスを移す
 *   - 正常な提出・一時保存は今までどおり
 * #407 一時保存の後に入力し直したら未保存と示し、「戻る」で保存するか選べるようにする。
 */
import * as React from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ERROR_SUMMARY_ID, SubmitForm } from '@/app/(couple)/mypage/tasks/[taskId]/SubmitForm';

const { push, refresh } = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }) }));
// 読み込み完了の判定は描画の外では使えない。ここでは読み込み済みとして扱う
vi.mock('@/lib/use-hydrated', () => ({ useHydrated: () => true }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: vi.fn(),
  // SubmitForm を関数として直接呼ぶテストがあるため、ref も描画の外で使えるようにする
  useRef: vi.fn((initial: unknown) => ({ current: initial })),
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
  bgmAnswer: 11,
  listAnswer: 12,
  baseline: 13,
  confirmingBack: 14,
  baseAt: 15,
  baseStatus: 16,
} as const;
const STATE_COUNT = Object.keys(STATE).length;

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
    const i = index++ % STATE_COUNT;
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
function props(submissionFormat: Format, extra: Record<string, unknown> = {}) {
  return {
    taskId: 'task-1',
    submissionFormat,
    choices: ['会場A', '会場B'],
    allowedFileTypes: ['png' as const],
    defaultText: '',
    defaultSelected: '',
    defaultComment: '',
    defaultFileId: null,
    defaultFileName: null,
    submitLabel: '提出する',
    resubmission: false,
    canSaveDraft: true,
    baseSubmittedAt: null,
    baseReviewStatus: null,
    backHref: '/mypage/tasks',
    ...extra,
  };
}

function html(format: Format, extra: Record<string, unknown> = {}) {
  return renderToStaticMarkup(createElement(SubmitForm, props(format, extra)));
}

type AnyProps = Record<string, unknown> & { children?: unknown };

/** 要素の木（SubmitForm を関数として呼んだ結果）から、条件に合う要素の props を探す。 */
function findProps(node: unknown, match: (props: AnyProps) => boolean): AnyProps | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findProps(child, match);
      if (found) return found;
    }
    return undefined;
  }
  if (!node || typeof node !== 'object' || !('props' in node)) return undefined;
  const props = (node as { props: AnyProps }).props;
  if (match(props)) return props;
  return findProps(props.children, match);
}

/**
 * SubmitForm を描画せずに関数として呼び、イベントの処理を取り出す。
 *   submit: フォームの onSubmit（提出）
 *   saveDraft: 「一時保存」ボタンの onClick
 *   change: id で指定した入力欄の onChange
 */
function handlers(format: Format, extra: Record<string, unknown> = {}) {
  const tree = SubmitForm(props(format, extra));
  const formProps = findProps(tree, (p) => typeof p.onSubmit === 'function')!;
  const draftProps = findProps(tree, (p) => p.children === '一時保存');
  return {
    submit: () => (formProps.onSubmit as (e: unknown) => void)({ preventDefault: () => {} }),
    saveDraft: () => (draftProps!.onClick as () => void)(),
    /** 「戻る」を押す。既定の移動を止めたら true */
    back: () => {
      let prevented = false;
      (findProps(tree, (p) => p.children === '戻る')!.onClick as (e: unknown) => void)({
        preventDefault: () => {
          prevented = true;
        },
      });
      return prevented;
    },
    /** 文言で指定したボタン（未保存の確認の中も含む）を押す */
    click: (label: string) =>
      (findProps(tree, (p) => p.children === label)!.onClick as () => void)(),
    change: (id: string, value: string) =>
      (findProps(tree, (p) => p.id === id)!.onChange as (e: unknown) => void)({
        target: { value },
      }),
  };
}

/** setFieldErrors に渡された更新関数を、今のエラーに当てはめた結果。 */
function nextFieldErrors(current: Record<string, string>) {
  const update = setters[STATE.fieldErrors]!.mock.calls.at(-1)![0] as (
    c: Record<string, string>,
  ) => Record<string, string>;
  return update(current);
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('確認のみのやることのひとこと欄', () => {
  it('確認のみでも任意のひとこと欄を出し、一時保存と未保存の案内は出さない', () => {
    const markup = html('none', { submitLabel: '確認しました' });
    expect(markup).toContain('ご質問・ひとこと（任意）');
    expect(markup).toContain('<textarea id="answer-comment"');
    expect(markup).not.toContain('一時保存');
    expect(markup).not.toContain('未保存の変更があります');
  });
});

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

  it('選択肢のエラーは各ラジオではなく radiogroup に結び付ける', () => {
    overrides[STATE.fieldErrors] = { selectedValue: '選んでください' };
    const markup = html('select');
    expect(markup).toContain(
      '<fieldset role="radiogroup" aria-labelledby="answer-choice-legend" aria-invalid="true" aria-describedby="answer-choice-error">',
    );
    const radios = markup.match(/<input id="answer-choice-\d"[^>]*>/g) ?? [];
    expect(radios).toHaveLength(2);
    for (const radio of radios) {
      expect(radio).not.toContain('aria-invalid');
      expect(radio).not.toContain('aria-describedby');
    }
    expect(markup).toContain('<p id="answer-choice-error" class="field-error">選んでください</p>');
  });

  it('添付のエラー（file／fileId）を添付欄に結び付け、要約では1件にまとめて欄へのリンクを出す', () => {
    overrides[STATE.error] = '添付ファイルを確認してください。';
    overrides[STATE.fieldErrors] = { file: 'png のファイルを選んでください', fileId: '不明' };
    const markup = html('file');
    expect(markup).toMatch(
      /<input id="answer-file"[^>]*aria-invalid="true" aria-describedby="answer-file-error"/,
    );
    expect(markup).toContain('id="answer-file-error"');
    expect(markup).toContain(`<div id="${ERROR_SUMMARY_ID}" tabindex="-1"`);
    expect(markup.match(/href="#answer-file"/g)).toHaveLength(1);
    expect(markup).toContain('添付ファイル: png のファイルを選んでください');
  });

  it('要約はフォーカスが見える枠を持ち、role="alert" を付けない（フォーカスでの読み上げと重ねない）', () => {
    overrides[STATE.error] = '入力内容を確認してください';
    overrides[STATE.fieldErrors] = { textValue: '回答を入力してください' };
    const markup = html('text');
    const summary = markup.match(new RegExp(`<div id="${ERROR_SUMMARY_ID}"[^>]*>`))![0];
    expect(summary).not.toContain('outline-none');
    expect(summary).toContain('focus:outline-2');
    expect(markup).not.toContain('role="alert"');
    expect(markup).toContain('入力内容を確認してください');
  });

  it('選択肢のエラーの移動先は、選択中の選択肢（無ければ先頭）', () => {
    overrides[STATE.error] = '入力内容を確認してください';
    overrides[STATE.fieldErrors] = { selectedValue: '選んでください' };
    expect(html('select')).toContain('href="#answer-choice-0"');
    overrides[STATE.selected] = '会場B';
    expect(html('select')).toContain('href="#answer-choice-1"');
  });
});

describe('入力し直したとき', () => {
  it('回答を入力するとその欄のエラーを消し、ほかに項目エラーが無ければ要約も消す', () => {
    overrides[STATE.error] = '入力内容を確認してください';
    overrides[STATE.fieldErrors] = { textValue: '回答を入力してください' };
    handlers('text').change('answer-text', '回答です');
    expect(setters[STATE.text]).toHaveBeenCalledWith('回答です');
    expect(nextFieldErrors({ textValue: '回答を入力してください' })).toEqual({});
    expect(setters[STATE.error]).toHaveBeenCalledWith(null);
  });

  it('ほかの欄のエラーが残っているときは要約を残す', () => {
    overrides[STATE.error] = '入力内容を確認してください';
    overrides[STATE.fieldErrors] = { textValue: '回答を入力してください', comment: '長すぎます' };
    handlers('text').change('answer-text', '回答です');
    expect(nextFieldErrors({ textValue: '回答を入力してください', comment: '長すぎます' })).toEqual(
      { comment: '長すぎます' },
    );
    expect(setters[STATE.error]).not.toHaveBeenCalled();
  });

  it('エラーが消えた後の描画では aria-invalid／aria-describedby と要約が外れる', () => {
    overrides[STATE.error] = null;
    overrides[STATE.fieldErrors] = {};
    const markup = html('text');
    expect(markup).not.toContain('aria-invalid');
    expect(markup).not.toContain('aria-describedby');
    expect(markup).not.toContain(ERROR_SUMMARY_ID);
  });

  describe('ファイルを選んだ直後（#534）', () => {
    const choose = (file: File) =>
      (
        findProps(SubmitForm(props('file')), (p) => p.id === 'answer-file')!.onChange as (
          e: unknown,
        ) => void
      )({ target: { files: [file] } });

    it('形式が違えば、提出を押す前にその欄へ出す', () => {
      choose(new File(['x'], 'wrong.csv', { type: 'text/csv' }));
      expect(nextFieldErrors({})).toEqual({ file: 'png のファイルを選んでください' });
      expect(setters[STATE.error]).not.toHaveBeenCalled();
    });

    it('5MBを超えれば、同じく出す', () => {
      choose(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.png'));
      expect(nextFieldErrors({})).toEqual({ file: 'ファイルは1件5MBまでにしてください' });
    });

    it('正しいファイルなら何も出さず、前の指摘は消す', () => {
      overrides[STATE.fieldErrors] = { file: 'png のファイルを選んでください' };
      overrides[STATE.error] = '添付ファイルを確認してください。';
      choose(new File(['a'], 'photo.png'));
      expect(setters[STATE.error]).toHaveBeenCalledWith(null);
      expect(nextFieldErrors({ file: 'png のファイルを選んでください' })).toEqual({});
    });
  });

  it('エラーの無い欄を入力しても、何も消さない', () => {
    overrides[STATE.fieldErrors] = { comment: '長すぎます' };
    handlers('text').change('answer-text', '回答です');
    expect(setters[STATE.fieldErrors]).not.toHaveBeenCalled();
    expect(setters[STATE.error]).not.toHaveBeenCalled();
  });
});

describe('送信に失敗したとき', () => {
  it('ローカルのファイル検証エラーでも要約を出してフォーカスを移し、送信はしない', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    overrides[STATE.file] = new File(['x'], 'wrong.csv', { type: 'text/csv' });
    handlers('file').submit();
    await flush();
    expect(setters[STATE.error]).toHaveBeenLastCalledWith('添付ファイルを確認してください。');
    expect(setters[STATE.fieldErrors]).toHaveBeenLastCalledWith({
      file: 'png のファイルを選んでください',
    });
    expect(focused).toEqual([ERROR_SUMMARY_ID]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('容量超過も同じく要約へフォーカスする', async () => {
    vi.stubGlobal('fetch', vi.fn());
    overrides[STATE.file] = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.png');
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

  it('一時保存に失敗したときも要約へフォーカスする', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: '入力内容を確認してください',
              details: [{ field: 'comment', reason: '長すぎます' }],
            },
          },
          { status: 400 },
        ),
      ),
    );
    handlers('text').saveDraft();
    await flush();
    expect(setters[STATE.fieldErrors]).toHaveBeenLastCalledWith({ comment: '長すぎます' });
    expect(setters[STATE.notice]).not.toHaveBeenCalledWith(expect.stringContaining('保存しました'));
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

describe('開いた後のプランナーの確認に気づけるようにする（#743）', () => {
  it('開いたときの確認状態を送り、一時保存したら下書きを新しい基準にする', async () => {
    const fetchMock = vi.fn(async () => Response.json({ submittedAt: '保存した日時' }));
    vi.stubGlobal('fetch', fetchMock);
    handlers('text', {
      baseSubmittedAt: '開いたときの日時',
      baseReviewStatus: 'needs_fix',
    }).saveDraft();
    await flush();
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({
      baseSubmittedAt: '開いたときの日時',
      baseReviewStatus: 'needs_fix',
    });
    expect(setters[STATE.baseAt]).toHaveBeenCalledWith('保存した日時');
    expect(setters[STATE.baseStatus]).toHaveBeenCalledWith('draft');
  });
});

describe('一時保存の後に入力し直したとき（#407）', () => {
  const SAVED = '入力中の内容を保存しました。あとから続きを入力できます。';
  const saved = { text: '保存した回答', selected: '', comment: '' };

  it('保存した内容のままなら「保存しました」を出す', () => {
    overrides[STATE.notice] = SAVED;
    overrides[STATE.text] = '保存した回答';
    overrides[STATE.baseline] = saved;
    const markup = html('text');
    expect(markup).toContain(SAVED);
    expect(markup).not.toContain('未保存の変更があります');
  });

  it('回答を変えると「保存しました」を消し、「未保存の変更があります」に切り替える', () => {
    overrides[STATE.notice] = SAVED;
    overrides[STATE.text] = '保存した回答に追記';
    overrides[STATE.baseline] = saved;
    const markup = html('text');
    expect(markup).not.toContain('保存しました');
    expect(markup).toMatch(
      /<div role="status" class="banner-warning"><span>未保存の変更があります/,
    );
  });

  it('補足を変えたときは未保存とみなす。ファイルを選んだだけでは案内を出さない', () => {
    overrides[STATE.comment] = '補足を追加';
    expect(html('text')).toContain('未保存の変更があります');
    overrides[STATE.comment] = '';
    overrides[STATE.file] = new File(['a'], 'photo.png');
    const markup = html('file');
    expect(markup).not.toContain('未保存の変更があります');
    expect(markup).toContain('photo.png');
  });

  it('ファイルを選んだだけでも、「戻る」では保存するか確認する', () => {
    overrides[STATE.file] = new File(['a'], 'photo.png');
    expect(handlers('file').back()).toBe(true);
  });

  it('変更が無ければ「戻る」はそのまま移動する', () => {
    expect(handlers('text').back()).toBe(false);
    expect(setters[STATE.confirmingBack]).not.toHaveBeenCalled();
  });

  it('未保存の変更があれば「戻る」で移動を止め、確認を開く', () => {
    overrides[STATE.text] = '追記';
    expect(handlers('text').back()).toBe(true);
    expect(setters[STATE.confirmingBack]).toHaveBeenCalledWith(true);
  });

  it('確認では「保存して戻る」と「編集を続ける」を選べる', () => {
    overrides[STATE.text] = '追記';
    overrides[STATE.confirmingBack] = true;
    const markup = html('text');
    expect(markup).toContain('保存していない変更があります');
    expect(markup).toContain('保存して戻る');
    expect(markup).toContain('編集を続ける');
    handlers('text').click('編集を続ける');
    expect(setters[STATE.confirmingBack]).toHaveBeenLastCalledWith(false);
    expect(push).not.toHaveBeenCalled();
  });

  it('一時保存できない（提出済み）宿題では「保存して戻る」を出さない', () => {
    overrides[STATE.text] = '追記';
    overrides[STATE.confirmingBack] = true;
    const markup = html('text', { canSaveDraft: false, submitLabel: '再提出する' });
    expect(markup).not.toContain('保存して戻る');
    expect(markup).toContain('「再提出する」を押してください');
  });

  it('「保存して戻る」は一時保存してから戻り先へ移り、保存した値を新しい基準にする', async () => {
    const fetchMock = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    overrides[STATE.text] = '追記した回答';
    overrides[STATE.confirmingBack] = true;
    handlers('text').click('保存して戻る');
    await flush();
    const body = JSON.parse(
      (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
    );
    expect(body).toMatchObject({ textValue: '追記した回答', draft: true });
    expect(setters[STATE.baseline]).toHaveBeenCalledWith({
      text: '追記した回答',
      selected: '',
      comment: '',
    });
    expect(push).toHaveBeenCalledWith('/mypage/tasks');
    expect(refresh).toHaveBeenCalled();
  });

  it('「保存して戻る」に失敗したら移動せず、入力を残したまま要約へフォーカスする', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { error: { code: 'INTERNAL_ERROR', message: '保存できませんでした', details: [] } },
          { status: 500 },
        ),
      ),
    );
    overrides[STATE.text] = '追記した回答';
    overrides[STATE.confirmingBack] = true;
    handlers('text').click('保存して戻る');
    await flush();
    expect(setters[STATE.confirmingBack]).toHaveBeenCalledWith(false);
    expect(push).not.toHaveBeenCalled();
    expect(setters[STATE.text]).not.toHaveBeenCalled();
    expect(setters[STATE.baseline]).not.toHaveBeenCalled();
    expect(focused).toEqual([ERROR_SUMMARY_ID]);
  });

  it('「保存せずに戻る」は保存せずに戻り先へ移る', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    overrides[STATE.text] = '追記';
    overrides[STATE.confirmingBack] = true;
    handlers('text').click('保存せずに戻る');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith('/mypage/tasks');
  });
});

describe('画像提出とリスト入力のUI', () => {
  it('画像提出では写真選択の案内を出し、CSVの案内は出さない', () => {
    const markup = html('file', { allowedFileTypes: ['png', 'jpg'] });
    expect(markup).toContain('写真・画像（PNG・JPG／1件5MBまで）');
    expect(markup).toContain('写真を選ぶ');
    expect(markup).not.toContain('CSV UTF-8');
  });

  it('リスト入力シートがあるときはアプリ内のカード入力と追加ボタンを出す', () => {
    const markup = html('text', {
      listSheet: {
        itemLabel: '持ち込みアイテム',
        columns: [
          { name: '品目', placeholder: '例：ウェルカムボード', required: true },
          { name: '数量', placeholder: null, required: false },
        ],
        maxRows: 10,
      },
    });
    expect(markup).toContain('持ち込みアイテムの一覧');
    expect(markup).toContain('＋ 持ち込みアイテムを追加');
    expect(markup).toContain('品目（必須）');
    expect(markup).toContain('数量（任意）');
  });
});
