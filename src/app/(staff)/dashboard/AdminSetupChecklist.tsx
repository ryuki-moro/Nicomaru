/**
 * D01 式場管理者の「式場の設定の残り」。案件のやることではなく、式場側の設定が残っているときだけ出す。
 *
 * 案件を登録する前に必要な設定（やること・プラン・プランナー・会場）と、担当者のいない案件が
 * あるときだけ出す。
 * すべて済んでいれば何も表示しない。
 */
import type { AppUser } from '@/lib/auth/session';
import { adminSetupD1 } from '@/lib/d1/admin';
import { localDB } from '@/lib/d1/runtime';
import Link from '@/components/Link';
import { ChevronRight } from './cards';

export async function AdminSetupChecklist({ user }: { user: AppUser }) {
  const setup = await adminSetupD1(await localDB(), user);
  const todos = [
    setup.templateCount === 0 && {
      href: '/templates',
      text: '式場のやること一覧が空です。新郎新婦に頼む準備を登録してください',
    },
    setup.planCount === 0 && {
      href: '/plan-types',
      text: '式場のプランが登録されていません。案件の登録にはプランが必要です',
    },
    setup.emptyPlanCount > 0 && {
      href: '/plan-types',
      text: `利用中のやることが1件も無いプランが${setup.emptyPlanCount}種類あります`,
    },
    // 招待済みで初回設定を待っているだけなら、下の「初回設定を待っている」行で案内する（#777）
    setup.plannerCount === 0 &&
      setup.invitedCount === 0 && {
        href: '/users/new',
        text: '利用中のプランナーがいません。プランナーを登録してください',
      },
    setup.hallCount === 0 && {
      href: '/halls',
      text: '式場の会場（ホール）が登録されていません。案件の会場を選べるよう登録してください',
    },
    setup.orphanCaseCount > 0 && {
      href: '/cases?scope=orphan',
      text: `停止・削除済みの担当者の案件が${setup.orphanCaseCount}件あります。担当者を変更してください`,
    },
    setup.invitedCount > 0 && {
      href: '/users',
      text: `初回設定を待っているプランナーが${setup.invitedCount}人います`,
    },
  ].filter((todo): todo is { href: string; text: string } => Boolean(todo));
  if (todos.length === 0) return null;
  return (
    <section className="mt-5">
      <h2 className="section-head">式場の設定の残り</h2>
      <ul className="mt-2 overflow-hidden rounded-card border border-border-light bg-surface">
        {todos.map((todo) => (
          <li key={todo.text} className="border-b border-border-light last:border-b-0">
            <Link
              href={todo.href}
              prefetch={false}
              className="flex items-center gap-3 px-4 py-3 text-body text-text-primary transition-colors hover:bg-field-filled-bg"
            >
              <span className="min-w-0 flex-1">{todo.text}</span>
              <ChevronRight />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
