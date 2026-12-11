import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { RiskNotCalculated } from '@/components/ui/RiskBadge';

describe('遅れの度合いの未算出 (#494)', () => {
  it('「—」ではなく「未算出」と見える文字で出す', () => {
    const html = renderToStaticMarkup(createElement(RiskNotCalculated));
    expect(html).toContain('未算出');
    expect(html).not.toContain('—');
    expect(html).not.toContain('sr-only');
  });
});
