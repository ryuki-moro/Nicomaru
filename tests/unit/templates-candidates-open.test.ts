// やることの一覧（T01）の「よく使うやることの候補」の開き方（#780）。
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { buildTemplateDraft } from '@/lib/ai/template-draft';

const { listTemplatesD1 } = vi.hoisted(() => ({ listTemplatesD1: vi.fn() }));

vi.mock('@/lib/auth/session', () => ({ getAppUser: async () => ({ id: 'u1', role: 'admin' }) }));
vi.mock('@/lib/d1/runtime', () => ({
  localDB: async () => ({ prepare: () => ({ all: async () => ({ results: [] }) }) }),
}));
vi.mock('@/lib/d1/admin', () => ({
  listTemplatesD1,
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

async function render(names: string[]) {
  listTemplatesD1.mockResolvedValue({ rows: names.map(template), hasNext: false });
  const page = await TemplateListPage({ searchParams: Promise.resolve({}) });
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
