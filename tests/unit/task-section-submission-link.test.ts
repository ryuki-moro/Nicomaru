/** #747 案件詳細のやること表から、確認待ち・確認後の提出内容へ移るリンク */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { TaskSection } from '@/app/(staff)/cases/[caseId]/TaskSection';
import type { TaskStatus } from '@/lib/constants';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const render = (status: TaskStatus, submissionId: string | null, readOnly = false) =>
  renderToStaticMarkup(
    createElement(TaskSection, {
      caseId: 'case-1',
      hasPlanType: true,
      readOnly,
      tasks: [
        {
          id: 'task-1',
          title: '料理コースの選択',
          dueDate: '2027-01-10',
          status,
          importance: 'normal',
          submissionFormat: 'select',
          submissionId,
          overdue: false,
          aiLabels: [],
          attachment: null,
        },
      ],
    }),
  );

describe('やること表の提出内容へのリンク', () => {
  it.each([
    ['submitted', '提出物を確認'],
    ['confirmed', '提出内容を見る'],
    ['needs_fix', '提出内容を見る'],
  ] as const)('%s の行は「%s」で提出内容の画面へ移れる', (status, label) => {
    expect(render(status, 'sub-1')).toMatch(
      new RegExp(`<a [^>]*href="/submissions/sub-1"[^>]*>${label}</a>`),
    );
  });

  it('開ける提出が無い行にはリンクを出さない', () => {
    expect(render('not_started', null)).not.toContain('/submissions/');
  });

  it('アーカイブ済みの案件では、行き先が開けないのでリンクを出さない', () => {
    expect(render('confirmed', 'sub-1', true)).not.toContain('/submissions/');
  });
});
