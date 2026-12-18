/**
 * ゲストの出欠（couple 向け）。
 *
 * 新郎新婦がゲストへ配る共通の回答URLを発行・表示し、届いた回答を一覧・集計する。
 * 回答URLは case_guest_forms に暗号化して保持しているので、ここで復号して再表示できる。
 * 案件の解決は挙式情報（/mypage/case）と同じく、参照できる案件から挙式日が近いものを主とする。
 */
import { GuestResponseList } from '@/components/guests/GuestResponseList';
import { NoCaseNotice } from '@/components/ui/NoCaseNotice';
import { requirePageUser } from '@/lib/auth/session';
import { decryptPii } from '@/lib/crypto';
import { appBaseUrl } from '@/lib/app-base-url';
import { buildGuestFormUrl, type GuestBook } from '@/lib/services/guests';
import Link from '@/components/Link';
import { GuestFormLink } from './GuestFormLink';
export const metadata = { title: 'ゲストの出欠' };
const LoadError = () => (
  <div role="alert" className="banner-error">
    <span>情報を読み込めませんでした。時間をおいて開き直してください。</span>
  </div>
);
async function D1CoupleGuests() {
  const user = await requirePageUser('couple');
  const { localDB } = await import('@/lib/d1/runtime');
  const { listCases } = await import('@/lib/d1/cases');
  const { activeGuestFormToken, loadGuestBook: load } = await import('@/lib/d1/guests');
  const { hasOfferedSeatingLayout } = await import('@/lib/d1/seating');
  let caseId: string | undefined;
  let tokenEnc: string | null = null;
  let book: GuestBook | null = null;
  let seatingReady = false;
  try {
    const db = await localDB();
    caseId = (await listCases(db, user)).items[0]?.id;
    if (caseId) {
      tokenEnc = await activeGuestFormToken(db, user, caseId);
      book = await load(db, user, caseId);
      seatingReady = await hasOfferedSeatingLayout(db, user, caseId);
    }
  } catch (error) {
    console.error('[mypage/guests] D1の読み込みに失敗しました', error);
    return <LoadError />;
  }
  if (!caseId) return <NoCaseNotice user={user} />;
  return (
    <GuestsView caseId={caseId} url={formUrl(tokenEnc)} book={book} seatingReady={seatingReady} />
  );
}
function formUrl(tokenEnc: string | null | undefined) {
  try {
    const token = decryptPii(tokenEnc);
    return token ? buildGuestFormUrl(appBaseUrl(), token) : null;
  } catch {
    // 鍵の差し替え等で復号できない場合は、未発行として扱い切り替えを促す
    return null;
  }
}
export default async function CoupleGuestsPage() {
  return D1CoupleGuests();
}
function GuestsView({
  caseId,
  url,
  book,
  seatingReady,
}: {
  caseId: string;
  url: string | null;
  book: GuestBook | null;
  seatingReady: boolean;
}) {
  return (
    <div className="flex flex-col gap-[14px]">
      <h1 className="page-title">ゲストの出欠</h1>

      <section className="card flex flex-col gap-3">
        <h2 className="text-body font-bold text-text-primary">回答URL</h2>
        <p className="text-label text-text-secondary">
          {'ゲストの皆さまにこのURLをお送りください。ゲストはログインせずに、ご出欠・年齢区分・性別・' +
            'おふたりとのご関係・ご住所・アレルギーや身体的なご事情を回答できます。ご家族などは同伴者としてまとめて回答できます。'}
        </p>
        <GuestFormLink caseId={caseId} url={url} />
      </section>

      <section className="card flex flex-col gap-3">
        <h2 className="text-body font-bold text-text-primary">届いた回答</h2>
        {book === null ? (
          <div role="alert" className="banner-error">
            <span>回答を読み込めませんでした。時間をおいて開き直してください。</span>
          </div>
        ) : (
          <GuestResponseList caseId={caseId} book={book} editable />
        )}
        <p className="text-label text-text-muted">
          回答は担当プランナーにも共有され、お料理や引出物の手配に使われます。
        </p>
      </section>

      {seatingReady ? (
        <Link href="/mypage/seating" className="btn-secondary block text-center">
          席次をつくる
        </Link>
      ) : (
        <p className="card text-label text-text-muted">
          席次は、プランナーから卓の配置が届くと決められます。
        </p>
      )}

      <Link href="/mypage/case" className="btn-secondary block text-center">
        挙式情報へ戻る
      </Link>
    </div>
  );
}
