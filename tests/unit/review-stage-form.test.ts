/**
 * #456 提出物確認フォーム（ReviewForm）と演出確認フォーム（StagePlanReview）の操作性・用語。
 *   - ReviewForm: 確認結果ラジオのラベルに 44px 以上の高さを確保する
 *   - ReviewForm: コメント欄・確認結果のエラー時に aria-invalid／aria-describedby を結び付け、入力で解除する
 *   - StagePlanReview: 入力欄ラベルをボタン名「修正をお願いする」とそろえる
 */
import * as React from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ReviewForm } from '@/app/(staff)/submissions/[submissionId]/ReviewForm';
import { StagePlanReview } from '@/components/stage/StagePlanReview';

const { push, refresh } = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }) }));
vi.mock('@/app/(staff)/submissions/[submissionId]/DraftAssist', () => ({
  DraftAssist: () => null,
}));
vi.mock('@/app/(staff)/submissions/[submissionId]/TranslationPanel', () => ({
  TranslationPanel: () => null,
}));
vi.mock('@/components/stage/StagePanorama', () => ({
  StagePanorama: () => null,
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: vi.fn(),
}));

// ReviewForm の useState の並び（宣言順）
const REVIEW_STATE = {
  decision: 0,
  comment: 1,
  pending: 2,
  summaryError: 3,
  fieldErrors: 4,
  baseSubmittedAt: 5,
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
    const i = index++ % 6;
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

const reviewProps = {
  submittedAt: '2026-12-17T00:00:00.000Z',
  submissionId: 'sub-1',
  caseId: 'case-1',
  taskId: 'task-1',
  taskTitle: '料理コースの選択',
  aiAvailable: false,
};

type AnyProps = Record<string, unknown> & { children?: unknown };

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

describe('ReviewForm（提出物確認フォーム）', () => {
  it('確認結果ラジオのラベルに 44px 以上の高さを確保し、エラーが無いときは aria-invalid を付けない', () => {
    const markup = renderToStaticMarkup(createElement(ReviewForm, reviewProps));
    const labels = markup.match(/<label[^>]*><input type="radio"[^>]*>[^<]*<\/label>/g) ?? [];
    expect(labels).toHaveLength(2);
    for (const label of labels) {
      expect(label).toContain('min-h-[44px]');
    }
    expect(markup).toContain('id="review-decision-confirmed"');
    expect(markup).not.toContain('aria-invalid');
    expect(markup).not.toContain('aria-describedby');
  });

  it('コメントにエラーがあるとき textarea に aria-invalid="true" と aria-describedby を付ける', () => {
    overrides[REVIEW_STATE.decision] = 'needs_fix';
    overrides[REVIEW_STATE.fieldErrors] = { comment: '直していただきたい点を入力してください' };
    const markup = renderToStaticMarkup(createElement(ReviewForm, reviewProps));
    expect(markup).toMatch(
      /<textarea id="review-comment"[^>]*class="field"[^>]*aria-invalid="true" aria-describedby="review-comment-error"/,
    );
    expect(markup).toContain(
      '<p id="review-comment-error" class="field-error">直していただきたい点を入力してください</p>',
    );
  });

  it('確認結果が未選択のエラーは radiogroup に結び付ける', () => {
    overrides[REVIEW_STATE.fieldErrors] = { decision: '確認結果を選択してください' };
    const markup = renderToStaticMarkup(createElement(ReviewForm, reviewProps));
    expect(markup).toContain(
      '<fieldset class="mb-4" role="radiogroup" aria-labelledby="review-decision-legend" aria-invalid="true" aria-describedby="review-decision-error">',
    );
    expect(markup).toContain(
      '<p id="review-decision-error" class="field-error">確認結果を選択してください</p>',
    );
  });

  it('確認結果が未選択のまま確定するとエラーを出し、先頭ラジオボタンへフォーカスを移す', () => {
    const tree = ReviewForm(reviewProps);
    const formProps = findProps(tree, (p) => typeof p.onSubmit === 'function')!;
    (formProps.onSubmit as (e: unknown) => void)({ preventDefault: () => {} });
    expect(setters[REVIEW_STATE.fieldErrors]).toHaveBeenLastCalledWith({
      decision: '確認結果を選択してください',
    });
    expect(focused).toEqual(['review-decision-confirmed']);
  });

  it('不備ありでコメントが空のまま確定するとエラーを出してコメント欄へフォーカスを移し、コメント入力でエラーを解除する', () => {
    overrides[REVIEW_STATE.decision] = 'needs_fix';
    const tree = ReviewForm(reviewProps);
    const formProps = findProps(tree, (p) => typeof p.onSubmit === 'function')!;
    (formProps.onSubmit as (e: unknown) => void)({ preventDefault: () => {} });
    expect(setters[REVIEW_STATE.fieldErrors]).toHaveBeenLastCalledWith({
      comment: '直していただきたい点を入力してください',
    });
    expect(focused).toEqual(['review-comment']);

    overrides[REVIEW_STATE.fieldErrors] = { comment: '直していただきたい点を入力してください' };
    setters.length = 0;
    const errorTree = ReviewForm(reviewProps);
    const textareaProps = findProps(errorTree, (p) => p.id === 'review-comment')!;
    (textareaProps.onChange as (e: unknown) => void)({
      target: { value: '人数を追記してください' },
    });
    expect(setters[REVIEW_STATE.comment]).toHaveBeenCalledWith('人数を追記してください');
    const updater = setters[REVIEW_STATE.fieldErrors]!.mock.calls.at(-1)![0] as (
      current: Record<string, string>,
    ) => Record<string, string>;
    expect(updater({ comment: '直していただきたい点を入力してください' })).toEqual({});
  });

  it('確定時は、画面を開いたときの提出日時を送る（描き直されても変えない #743）', async () => {
    const fetchMock = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    overrides[REVIEW_STATE.decision] = 'confirmed';
    overrides[REVIEW_STATE.baseSubmittedAt] = '開いたときの日時';
    const tree = ReviewForm(reviewProps);
    const formProps = findProps(tree, (p) => typeof p.onSubmit === 'function')!;
    (formProps.onSubmit as (e: unknown) => void)({ preventDefault: () => {} });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({
      baseSubmittedAt: '開いたときの日時',
      decision: 'confirmed',
    });
  });

  it('確認済に切り替えると確認結果とコメントのエラーを解除する', () => {
    overrides[REVIEW_STATE.decision] = 'needs_fix';
    overrides[REVIEW_STATE.fieldErrors] = {
      decision: '確認結果を選択してください',
      comment: '直していただきたい点を入力してください',
    };
    const tree = ReviewForm(reviewProps);
    const confirmedRadio = findProps(tree, (p) => p.type === 'radio' && p.value === 'confirmed')!;
    (confirmedRadio.onChange as () => void)();
    expect(setters[REVIEW_STATE.decision]).toHaveBeenCalledWith('confirmed');
    const updater = setters[REVIEW_STATE.fieldErrors]!.mock.calls.at(-1)![0] as (
      current: Record<string, string>,
    ) => Record<string, string>;
    expect(
      updater({
        decision: '確認結果を選択してください',
        comment: '直していただきたい点を入力してください',
      }),
    ).toEqual({});
  });
});

describe('StagePlanReview（演出確認フォーム）', () => {
  it('連絡欄のラベルをボタン名「修正をお願いする」とそろえた文言にする', () => {
    const markup = renderToStaticMarkup(
      createElement(StagePlanReview, {
        caseId: 'case-1',
        plan: {
          status: 'submitted',
          version: 1,
          feedback: null,
          submittedAt: '2026-12-01T10:00:00.000Z',
          pins: [],
        },
        hallSize: { hallShape: 'wide', widthM: 18, depthM: 12, takasagoX: 0.5, takasagoY: 0.12 },
        tour: null,
        editable: true,
      }),
    );
    expect(markup).toContain('新郎新婦への連絡（修正をお願いするときは必須）');
    expect(markup).toContain('修正をお願いする');
    expect(markup).not.toContain('差し戻すときは必須');
  });
});
