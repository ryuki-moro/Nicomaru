/**
 * 席次（couple 向け、#181・D1版）。
 *
 * プランナーから届いた配置パターンから1つ選び、確認済みの出席者を卓に割り当てて提出する。
 * 案件の解決はゲストの出欠（/mypage/guests）と同じく、参照できる案件から挙式日が近いものを主とする。
 */
import { SeatingChartEditor } from '@/components/seating/SeatingChartEditor';
import { NoCaseNotice } from '@/components/ui/NoCaseNotice';
import { requirePageUser } from '@/lib/auth/session';
import { AUTO_GUEST_TAGS, customTagKey } from '@/lib/guest-tags';
import { seatGuestsFromBook } from '@/lib/seating/guests';
import { summarizeGuestResponses } from '@/lib/services/guests';
import Link from '@/components/Link';
export const metadata = { title: '席次' };
const LoadError = () => (
  <div role="alert" className="banner-error">
    <span>情報を読み込めませんでした。時間をおいて開き直してください。</span>
  </div>
);
async function D1CoupleSeating() {
  const user = await requirePageUser('couple');
  const { localDB } = await import('@/lib/d1/runtime');
  const { listCases } = await import('@/lib/d1/cases');
  const { loadGuestBook: loadBook } = await import('@/lib/d1/guests');
  const { loadSeatingChart, loadSeatingLayouts } = await import('@/lib/d1/seating');
  const { loadCaseHallSize } = await import('@/lib/d1/halls');
  const { loadCaseTour } = await import('@/lib/d1/panoramas');
  let data: {
    caseId: string;
    layouts: Awaited<ReturnType<typeof loadSeatingLayouts>>;
    chart: Awaited<ReturnType<typeof loadSeatingChart>>;
    guests: ReturnType<typeof seatGuestsFromBook>['guests'];
    info: ReturnType<typeof seatGuestsFromBook>['info'];
    tagLabels: Record<string, string>;
    hallSize: Awaited<ReturnType<typeof loadCaseHallSize>>;
    hasTour: boolean;
    pendingGuests: number;
  } | null = null;
  let waiting = false;
  try {
    const db = await localDB();
    const caseId = (await listCases(db, user)).items[0]?.id;
    if (!caseId) {
      waiting = true;
    } else {
      const [layouts, chart, guestBook, hallSize, tour] = await Promise.all([
        loadSeatingLayouts(db, user, caseId),
        loadSeatingChart(db, user, caseId),
        loadBook(db, user, caseId),
        loadCaseHallSize(db, user, caseId),
        loadCaseTour(db, user, caseId),
      ]);
      const { guests, info } = seatGuestsFromBook(guestBook);
      data = {
        caseId,
        layouts,
        chart,
        hallSize,
        hasTour: tour !== null,
        pendingGuests: summarizeGuestResponses(guestBook.responses).pendingPeople,
        guests,
        info,
        tagLabels: {
          ...Object.fromEntries(AUTO_GUEST_TAGS.map((t) => [t.key, t.label])),
          ...Object.fromEntries(guestBook.tags.map((t) => [customTagKey(t.id), t.name])),
        },
      };
    }
  } catch (error) {
    console.error('[mypage/seating] D1の読み込みに失敗しました', error);
    return <LoadError />;
  }
  if (waiting || !data) return <NoCaseNotice user={user} />;
  return (
    <div className="flex flex-col gap-[14px]">
      <h1 className="page-title">席次</h1>
      {data.guests.length === 0 && (
        <div role="status" className="banner-info flex-col items-start">
          <p>
            あなたの作業です。
            {data.pendingGuests > 0
              ? `確認待ちのご出席が${data.pendingGuests}名います。`
              : 'ご出席の回答がまだありません。'}
            「ゲストの出欠」で確認済みにすると、席次に入ります。
          </p>
          <Link
            href="/mypage/guests"
            className="inline-flex min-h-11 items-center font-bold underline"
          >
            ゲストの出欠を見る
          </Link>
        </div>
      )}
      <SeatingChartEditor
        caseId={data.caseId}
        layouts={data.layouts}
        guests={data.guests}
        info={data.info}
        tagLabels={data.tagLabels}
        chart={data.chart}
        hallSize={data.hallSize}
        hasTour={data.hasTour}
      />
      {data.guests.length > 0 && (
        <Link href="/mypage/guests" className="btn-secondary block text-center">
          ゲストの出欠へ戻る
        </Link>
      )}
    </div>
  );
}
export default async function CoupleSeatingPage() {
  return D1CoupleSeating();
}
