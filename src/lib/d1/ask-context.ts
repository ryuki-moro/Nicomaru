/**
 * AIへの質問に渡す、案件のアプリ上のデータ（#893）。
 * 既存の取得関数だけを呼ぶので、権限の判定（見える案件か・新郎新婦か）はそれぞれの関数に従う。
 * 節ごとに `[app:<節>]` で始まる短い文にして、プロンプトを小さく保つ。
 * ゲストの住所・連絡先・アレルギーなどの値は入れない（人数だけ）。
 */
import type { AppUser } from '@/lib/auth/session';
import { INCOMPLETE_TASK_STATUSES } from '@/lib/constants';
import { todayInJst } from '@/lib/format';
import { daysBetween, phaseNameFor } from '@/lib/services/schedule';
import { summarizeGuestResponses } from '@/lib/services/guests';
import type { D1Database } from '@cloudflare/workers-types';
import { caseRow } from './cases';
import { loadGuestBook } from './guests';
import { unreadCounts } from './messages';
import { countUnreadNotifications } from './notifications';
import { loadSeatingChart } from './seating';
import { loadStagePlan } from './stage';
import { taskList, taskStatusCounts } from './tasks';

export const ASK_SECTIONS = [
  'case',
  'timeline',
  'tasks',
  'guests',
  'seating',
  'stage',
  'notifications',
  'chat',
] as const;
export type AskSection = (typeof ASK_SECTIONS)[number];

export const ASK_SECTION_LINKS: Record<AskSection, { title: string; href: string }> = {
  case: { title: '挙式情報', href: '/mypage/case' },
  timeline: { title: '準備の流れ', href: '/mypage/timeline' },
  tasks: { title: 'やること', href: '/mypage/tasks' },
  guests: { title: 'ゲストの出欠', href: '/mypage/guests' },
  seating: { title: '席次', href: '/mypage/seating' },
  stage: { title: '演出', href: '/mypage/stage' },
  notifications: { title: 'お知らせ', href: '/mypage/notifications' },
  chat: { title: 'チャット', href: '/mypage/chat' },
};

const STATUS_LABEL = {
  draft: '作成中',
  submitted: '提出済み（プランナーの確認待ち）',
  approved: '確定',
  returned: '差し戻し（修正のお願いあり）',
};
const NAME_LIMIT = 10;

export async function loadAskContext(
  db: D1Database,
  user: AppUser,
  caseId: string,
  today: string = todayInJst(),
): Promise<string> {
  const c = await caseRow(db, user, caseId);
  const [tasks, counts, book, seating, stage, notifications, unread] = await Promise.all([
    taskList(db, user, INCOMPLETE_TASK_STATUSES, 0),
    taskStatusCounts(db, user),
    loadGuestBook(db, user, caseId),
    loadSeatingChart(db, user, caseId),
    loadStagePlan(db, user, caseId),
    countUnreadNotifications(db, user),
    unreadCounts(db, user, [caseId]),
  ]);

  const days = daysBetween(c.wedding_date, today);
  const lines: Record<AskSection, string> = {
    case:
      `挙式日は${c.wedding_date}${c.wedding_time ? ` ${c.wedding_time}` : ''}` +
      `（${days >= 0 ? `あと${days}日` : '挙式日は過ぎています'}）。` +
      `担当プランナーは${c.user_profiles?.display_name ?? '未定'}。` +
      (c.plan_types ? `プランは${c.plan_types.name}。` : ''),
    timeline:
      days >= 0
        ? `いまは挙式の「${phaseNameFor(c.wedding_date, today)}」の時期。`
        : '挙式日を過ぎています。',
    tasks: '',
    guests: '',
    seating: '',
    stage: '',
    notifications: `未読のお知らせは${notifications}件。`,
    chat: `プランナーとのチャットの未読は${unread[caseId] ?? 0}件。`,
  };

  const incomplete = INCOMPLETE_TASK_STATUSES.reduce((n, s) => n + (counts[s] ?? 0), 0);
  const overdue = tasks.filter((t) => t.due_date < today).length;
  const fixes = tasks.filter((t) => t.status === 'needs_fix').map((t) => t.title);
  lines.tasks =
    incomplete === 0
      ? '未完了のやることはありません。'
      : `未完了は${incomplete}件、期限切れ${overdue}件。期限が近い順に、` +
        tasks
          .slice(0, 5)
          .map((t) => `${t.title}（${t.due_date}）`)
          .join('、') +
        '。' +
        (fixes.length ? `差し戻し中: ${fixes.join('、')}。` : '');

  const summary = summarizeGuestResponses(book.responses);
  const answered = summary.attendingPeople + summary.declinedPeople;
  lines.guests =
    book.responses.length === 0
      ? 'ゲストの回答はまだありません。'
      : `出席${summary.attendingPeople}人、欠席${summary.declinedPeople}人` +
        (c.guest_count === null ? '' : `、未回答${Math.max(0, c.guest_count - answered)}人`) +
        `（予定人数は${c.guest_count ?? '未設定'}人）。` +
        (summary.allergyPeople + summary.assistancePeople > 0
          ? `アレルギーまたは配慮が必要な出席者あり（延べ${summary.allergyPeople + summary.assistancePeople}人）。`
          : '');

  const seated = new Set(Object.values(seating.seating).flat());
  const unseated = book.responses
    .filter((r) => !r.duplicateOf && r.attending)
    .flatMap((r) => r.people)
    .filter((p) => p.checked && !seated.has(p.id))
    .map((p) => p.fullName);
  lines.seating =
    summary.attendingPeople === 0 && seating.version === 0
      ? '席次はまだありません。'
      : `席次は${STATUS_LABEL[seating.status]}。` +
        (unseated.length
          ? `席が決まっていないのは${unseated.length}人（${unseated.slice(0, NAME_LIMIT).join('、')}${unseated.length > NAME_LIMIT ? ' ほか' : ''}）。`
          : '席が決まっていない出席者はいません。');

  lines.stage =
    stage.version === 0 && stage.pins.length === 0
      ? '演出はまだありません。'
      : `演出は${STATUS_LABEL[stage.status]}。ピンは${stage.pins.length}個。`;

  return ASK_SECTIONS.map((s) => `[app:${s}] ${lines[s]}`).join('\n');
}
