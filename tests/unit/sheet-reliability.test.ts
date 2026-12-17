import { createElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  getAppUser: vi.fn(),
  requirePageUser: vi.fn(),
  listCases: vi.fn(),
  caseRow: vi.fn(),
  hasArchivedCase: vi.fn(),
  sheetData: vi.fn(),
  sheetDraftState: vi.fn(),
  recordSheet: vi.fn(),
  requestSheetDraft: vi.fn(),
  listCommunications: vi.fn(),
  listFollowLogs: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({
  getAppUser: m.getAppUser,
  requirePageUser: m.requirePageUser,
}));
vi.mock('@/lib/auth/login-redirect', () => ({
  redirectToLogin: () => {
    throw new Error('REDIRECT:/login');
  },
}));
vi.mock('@/lib/d1/runtime', () => ({ localDB: async () => ({}) }));
vi.mock('@/lib/d1/cases', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/d1/cases')>()),
  listCases: m.listCases,
  caseRow: m.caseRow,
  hasArchivedCase: m.hasArchivedCase,
}));
vi.mock('@/lib/d1/messages', () => ({ unreadCounts: async () => ({}) }));
vi.mock('@/lib/d1/follow', () => ({
  listCommunications: m.listCommunications,
  listFollowLogs: m.listFollowLogs,
}));
vi.mock('@/lib/d1/sheet', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/d1/sheet')>()),
  sheetData: m.sheetData,
  sheetDraftState: m.sheetDraftState,
  recordSheet: m.recordSheet,
  requestSheetDraft: m.requestSheetDraft,
}));
vi.mock('next/cache', () => ({ revalidatePath: m.revalidatePath }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) =>
    createElement('a', { href }, children),
}));
vi.mock('@/app/(staff)/cases/[caseId]/sheet/SheetDraftPanel', () => ({
  SheetDraftPanel: ({ requestSlot }: { requestSlot: ReactNode }) => requestSlot,
}));
vi.mock('@/app/(staff)/cases/[caseId]/sheet/PrintButton', () => ({ PrintButton: () => null }));

import MyPage from '@/app/(couple)/mypage/page';
import type { NoCaseNotice } from '@/components/ui/NoCaseNotice';
import {
  recordSheetAction,
  requestSheetDraftAction,
} from '@/app/(staff)/cases/[caseId]/sheet/actions';
import { MeetingSheetPageD1 } from '@/app/(staff)/cases/[caseId]/sheet/SheetPageD1';
import { notFound } from '@/lib/errors';

const CASE_ID = 'case-1';
const planner = { id: 'planner-1', role: 'planner' };
const target = {
  id: CASE_ID,
  case_code: 'CASE01',
  wedding_date: '2030-02-01',
  venue_room: null,
  guest_count: 30,
  plan_types: null,
  user_profiles: null,
  couple_profiles: [],
  case_tasks: [
    { id: 't1', title: '招待者リスト', due_date: '2030-01-01', status: 'not_started' },
    { id: 't2', title: '済んだ宿題', due_date: '2030-01-02', status: 'confirmed' },
  ],
};
const form = () => {
  const data = new FormData();
  data.set('caseId', CASE_ID);
  return data;
};
const idle = { status: 'idle', message: '' } as const;
const RELOAD = 'もう一度読み込む';

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  m.getAppUser.mockResolvedValue(planner);
  m.requirePageUser.mockResolvedValue({ id: 'couple-1', role: 'couple' });
  m.sheetData.mockResolvedValue({ target, lastSheet: null });
  m.sheetDraftState.mockResolvedValue({
    status: { available: false },
    job: null,
  });
  m.hasArchivedCase.mockResolvedValue(false);
  m.listCommunications.mockResolvedValue([]);
  m.listFollowLogs.mockResolvedValue({ items: [] });
});

// 案件なしの案内は非同期コンポーネントなので、ページが返した要素を自分で解決して描画する。
async function renderNoCase() {
  const el = (await MyPage()) as ReactElement<{ user: never }>;
  return renderToStaticMarkup(await (el.type as typeof NoCaseNotice)(el.props));
}

describe('マイページの読み込み失敗', () => {
  it('案件を読めなかったときは「案件なし」ではなくエラーと再読込を示す', async () => {
    m.listCases.mockRejectedValue(new Error('D1 unavailable'));
    const html = renderToStaticMarkup(await MyPage());
    expect(html).toContain('role="alert"');
    expect(html).toContain('情報を読み込めませんでした');
    expect(html).toContain(RELOAD);
    expect(html).not.toContain('担当プランナーが準備を進めています');
  });

  it('案件が本当に無いときは従来どおりの空表示', async () => {
    m.listCases.mockResolvedValue({ items: [] });
    const html = await renderNoCase();
    expect(html).toContain('担当プランナーが準備を進めています');
    expect(html).not.toContain('role="alert"');
  });

  it('アーカイブ済みの案件だけが紐づくときは閲覧終了の案内を出す', async () => {
    m.listCases.mockResolvedValue({ items: [] });
    m.hasArchivedCase.mockResolvedValue(true);
    const html = await renderNoCase();
    expect(html).toContain('閲覧できる期間が終了しました');
    expect(html).not.toContain('担当プランナーが準備を進めています');
  });
});

describe('準備シートの表示', () => {
  const render = async () =>
    renderToStaticMarkup(await MeetingSheetPageD1({ caseId: CASE_ID, user: planner }));

  it('案件が無い・権限外は404へ', async () => {
    m.sheetData.mockRejectedValue(notFound());
    await expect(render()).rejects.toThrow('REDIRECT:/error?code=404');
  });

  it('読み込みの失敗を404に偽装せず、エラーと再読込を示す', async () => {
    m.sheetData.mockRejectedValue(new Error('D1 unavailable'));
    const html = await render();
    expect(html).toContain('情報を読み込めませんでした');
    expect(html).toContain(RELOAD);
    expect(html).not.toContain('打ち合わせメモ');
  });

  it('連絡履歴・フォロー記録を読めないときは「記録なし」と区別して示す', async () => {
    m.listCommunications.mockRejectedValue(new Error('x'));
    m.listFollowLogs.mockRejectedValue(new Error('x'));
    const html = await render();
    expect(html).toContain('連絡履歴を読み込めませんでした');
    expect(html).toContain('フォロー記録を読み込めませんでした');
    expect(html).not.toContain('まだありません');
    expect(html).toContain('招待者リスト');
  });

  it('履歴が本当に空のときは見出しを立てず1行にまとめる', async () => {
    const html = await render();
    expect(html).toContain('直近の連絡・フォロー記録</span>：まだありません。');
    expect(html).not.toContain('<h3 class="section-head">直近の連絡</h3>');
    expect(html).not.toContain('<h3 class="section-head">フォロー記録</h3>');
    expect(html).not.toContain('読み込めませんでした');
  });

  it('画面の見出しは1つ。シート本体の見出しは印刷時だけ出す', async () => {
    const html = await render();
    const title = '様 打ち合わせ前準備シート';
    expect(html.match(/<h1[^>]*>[^<]*様 打ち合わせ前準備シート<\/h1>/)).not.toBeNull();
    expect(html).toMatch(
      /<h2 class="hidden [^"]*print:block">[^<]*様 打ち合わせ前準備シート<\/h2>/,
    );
    expect(html.split(title)).toHaveLength(3);
  });
});

describe('準備シートの記録・下書き依頼', () => {
  it('記録は保存時に読み直した宿題の状況から作り、成功を返す', async () => {
    m.recordSheet.mockResolvedValue('sheet-1');
    const result = await recordSheetAction(idle, form());
    expect(result.status).toBe('success');
    expect(m.recordSheet).toHaveBeenCalledTimes(1);
    const summary = m.recordSheet.mock.calls[0]![3];
    expect(summary).toMatchObject({
      caseCode: 'CASE01',
      totalTasks: 2,
      doneTasks: 1,
      pendingTasks: [{ title: '招待者リスト', dueDate: '2030-01-01', status: 'not_started' }],
    });
    expect(m.revalidatePath).toHaveBeenCalledWith(`/cases/${CASE_ID}/sheet`);
  });

  it('保存に失敗したら成功と言わず、再検証もしない', async () => {
    m.recordSheet.mockRejectedValue(new Error('sensitive database detail'));
    const result = await recordSheetAction(idle, form());
    expect(result.status).toBe('error');
    expect(result.message).toContain('記録できませんでした');
    expect(result.message).not.toContain('sensitive');
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });

  it('宿題を読めなかったときは記録しない', async () => {
    m.sheetData.mockRejectedValue(new Error('D1 unavailable'));
    const result = await recordSheetAction(idle, form());
    expect(result.status).toBe('error');
    expect(m.recordSheet).not.toHaveBeenCalled();
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });

  it('下書き依頼の失敗を成功と言わない', async () => {
    m.requestSheetDraft.mockRejectedValue(new Error('x'));
    const failed = await requestSheetDraftAction(idle, form());
    expect(failed.status).toBe('error');
    expect(failed.message).toContain('下書きを依頼できませんでした');
    expect(m.revalidatePath).not.toHaveBeenCalled();

    m.requestSheetDraft.mockResolvedValue({});
    const ok = await requestSheetDraftAction(idle, form());
    expect(ok.status).toBe('success');
    expect(m.revalidatePath).toHaveBeenCalledWith(`/cases/${CASE_ID}/sheet`);
  });

  it('ログインなし・権限外は従来どおりリダイレクト', async () => {
    m.getAppUser.mockResolvedValue(null);
    await expect(recordSheetAction(idle, form())).rejects.toThrow('REDIRECT:/login');
    m.getAppUser.mockResolvedValue({ id: 'c', role: 'couple' });
    await expect(requestSheetDraftAction(idle, form())).rejects.toThrow('REDIRECT:/error?code=403');
  });
});
