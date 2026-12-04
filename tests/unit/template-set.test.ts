import { describe, expect, it } from 'vitest';

import { buildTemplateSetDraft, keepExistingTemplates } from '@/lib/ai/template-set';

const templates = [
  { id: 'a', name: '席次', dueOffsetDays: 30, active: true },
  { id: 'b', name: '招待客リスト', dueOffsetDays: 90, active: true },
  { id: 'c', name: '停止中', dueOffsetDays: 60, active: false },
];

describe('template set draft', () => {
  it('利用中のテンプレートだけを、挙式から遠い順に連番で案にする', () => {
    expect(buildTemplateSetDraft(templates)).toEqual([
      { taskTemplateId: 'b', displayOrder: 0 },
      { taskTemplateId: 'a', displayOrder: 1 },
    ]);
  });

  it('存在しない・停止中・重複のテンプレートは案から落とす', () => {
    const picks = [
      { taskTemplateId: 'a', displayOrder: 0 },
      { taskTemplateId: 'ghost', displayOrder: 1 },
      { taskTemplateId: 'c', displayOrder: 2 },
      { taskTemplateId: 'a', displayOrder: 3 },
    ];
    expect(keepExistingTemplates(picks, templates)).toEqual([
      { taskTemplateId: 'a', displayOrder: 0 },
    ]);
  });
});
