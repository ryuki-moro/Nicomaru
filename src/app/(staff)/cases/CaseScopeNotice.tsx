/**
 * 一覧が「進行中」以外に絞られているときに出す表示。
 * 絞り込みを示し、scope だけを外した一覧（検索語と並び順は残す）へ戻すリンクを置く。
 */
import Link from '@/components/Link';

import { caseListHref, type CaseListScope, type CaseListState } from './caseListLinks';

const SCOPE_TEXT: Record<Exclude<CaseListScope, 'active'>, string> = {
  delayed: '遅れそうな案件だけを表示中',
  after: '式後（アーカイブ前）の案件だけを表示中',
  orphan: '担当者が停止・削除済みの案件だけを表示中',
  archived: 'アーカイブ済みの案件だけを表示中',
};

export function CaseScopeNotice({ state, count }: { state: CaseListState; count: number | null }) {
  if (state.scope === 'active') return null;
  return (
    <div className="banner-info" data-testid="case-scope-notice">
      <span>
        {SCOPE_TEXT[state.scope]}
        {count !== null && `（${count}件）`}
      </span>
      <Link href={caseListHref({ ...state, scope: 'active', page: 1 })} className="btn-ghost">
        すべての案件を表示
      </Link>
    </div>
  );
}
