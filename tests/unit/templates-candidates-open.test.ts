// やることの一覧（T01）の「よく使うやることの候補」の開き方（#780）と、登録直後の案内（#791）。
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { buildTemplateDraft } from '@/lib/ai/template-draft';

const { listTemplatesD1, getTemplateD1, assignments } = vi.hoisted(() => ({
  listTemplatesD1: vi.fn(),
  getTemplateD1: vi.fn(),
  assignments: [] as { task_template_id: string; plan_type_id: string }[],
}));

vi.mock('@/lib/auth/session', () => ({ getAppUser: async () => ({ id: 'u1', role: 'admin' }) }));
vi.mock('@/lib/d1/runtime', () => ({
  localDB: async () => ({ prepare: () => ({ all: async () => ({ results: assignments }) }) }),
}));
vi.mock('@/lib/d1/admin', () => ({
  listTemplatesD1,
  getTemplateD1,
  listPlanTypesD1: async () => ({ rows: [] }),
}));
vi.mock('@/app/(staff)/templates/TemplateDraftPanel', () => ({
  TemplateDraftPanel: () => createElement('p', null, '候補の表'),
}));

import TemplateListPage from '@/app/(staff)/templates/page';

function template(name: string, i: number) {
  return {
    id: `t${i}`,
    name,
    submission_format: 'text',
    due_offset_days: 30,
    importance: 'normal',
    is_required: false,
    active: true,
  };
}

async function render(names: string[], created?: string) {
  listTemplatesD1.mockResolvedValue({ rows: names.map(template), hasNext: false });
  const page = await TemplateListPage({ searchParams: Promise.resolve({ created }) });
  return renderToStaticMarkup(page);
}

describe('よく使うやることの候補（#780）', () => {
  it('やることを1件登録したあとも、候補が残っていれば開いたまま出す', async () => {
    const [first] = buildTemplateDraft({ existing: [] }).templates;
    const html = await render([first!.name]);
    expect(html).toMatch(/<details open=""[^>]*>/);
    expect(html).toContain('候補の表');
  });

  it('候補をすべて登録したら欄を出さない', async () => {
    const all = buildTemplateDraft({ existing: [] }).templates.map((t) => t.name);
    const html = await render(all);
    expect(html).not.toContain('よく使うやることの候補');
  });
});

describe('やることを登録した直後の案内（#791）', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  getTemplateD1.mockResolvedValue({ id, name: '招待客リストの作成' });

  it('どのプランにも入っていなければ、そう知らせてプランへの追加に案内する', async () => {
    assignments.length = 0;
    const html = await render(['招待客リストの作成'], id);
    expect(html).toContain('『招待客リストの作成』を登録しました。');
    expect(html).toContain('まだどのプランにも入っていない');
    expect(html).toContain('href="/plan-types"');
  });

  it('プランに入っていれば、登録できたことだけを知らせる', async () => {
    assignments.splice(0, assignments.length, { task_template_id: id, plan_type_id: 'p1' });
    const html = await render(['招待客リストの作成'], id);
    expect(html).toContain('『招待客リストの作成』を登録しました。');
    expect(html).not.toContain('まだどのプランにも入っていない');
  });
});
