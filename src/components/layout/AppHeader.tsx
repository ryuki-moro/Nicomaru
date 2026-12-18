/**
 * 全画面共通ヘッダー（4-3 全画面共通仕様）。
 *   サービス名／ログイン中の利用者種別・表示名／ログアウト（機能1-5）。
 *   couple 側は最小構成にする。パンくずはヘッダーではなく各画面が Breadcrumbs で描画する。
 *   staff 側はヘッダー内にグローバルナビ（StaffNav）を常設する。couple 側の主要導線は下部の CoupleNav。
 */
import Link from '@/components/Link';

import { DemoRoleSwitcher } from '@/components/layout/DemoRoleSwitcher';
import { LogoutButton } from '@/components/layout/LogoutButton';
import { StaffNav } from '@/components/layout/StaffNav';
import { COUPLE_LOGIN_PATH, STAFF_LOGIN_PATH } from '@/lib/auth/login-path';
import { TestRoleSwitcher } from '@/components/layout/TestRoleSwitcher';
import { CASE_WORK_ROLES, isStaff, ROLE_LABEL, type Role } from '@/lib/constants';
import { demoMailbox, localD1 } from '@/lib/d1/mode';

/**
 * 立場ごとの色。同じ画面構成でも、誰として操作しているかを色と文言で示す。白文字とのコントラスト比は4.5以上。
 *
 * 以前はヘッダーの上に「〇〇として操作中」の帯を1段使っていたが、右上の「立場 / 氏名」と内容が重なり、
 * スマホでは本文が始まるまでの高さを押し上げていた（docs/ui-review/info-load 中-1）。
 * いまは右上の立場を色つきの札にし、ヘッダーの上端に同じ色の線を引いて、段を増やさずに立場を示す。
 */
const ROLE_BAND: Partial<Record<Role, { chip: string; edge: string; note: string }>> = {
  system_admin: {
    chip: 'bg-[#1f3a5f]',
    edge: 'border-t-[#1f3a5f]',
    note: '式場管理者の登録・管理を行います',
  },
  admin: {
    chip: 'bg-[#2f6b4f]',
    edge: 'border-t-[#2f6b4f]',
    note: '自式場のプランナーと案件を管理します',
  },
  planner: {
    chip: 'bg-[#a3385f]',
    edge: 'border-t-[#a3385f]',
    note: '担当案件と提出物を確認します',
  },
};

/** ローカル検証の案内。以前は全画面の本文の上に青いバナーで出していた（中-1）。 */
const LOCAL_NOTE = 'データはこのPCの中だけに保存し、外部への送信は行いません';

interface Props {
  role: Role;
  displayName: string;
  /** couple 側はヘッダーを最小構成にする */
  minimal?: boolean;
  /** 本人宛ての未確認お知らせ件数。couple は目印、planner／admin は数をベルに出す */
  unreadNotifications?: number;
}

export function AppHeader({ role, displayName, minimal = false, unreadNotifications = 0 }: Props) {
  const band = minimal ? undefined : ROLE_BAND[role];
  const unreadCount = unreadNotifications > 0 ? unreadNotifications : 0;
  const notificationLabel = unreadCount > 0 ? `お知らせ（未読${unreadCount}件）` : 'お知らせ';
  // system_admin は案件業務の画面を開けないので、お知らせも持たない
  const notificationHref =
    role === 'couple' ? '/mypage/notifications' : CASE_WORK_ROLES.includes(role) ? '/inbox' : null;
  return (
    <header
      className={`no-print border-b border-border-light bg-surface ${band ? `border-t-4 ${band.edge}` : ''}`}
    >
      <DemoRoleSwitcher role={role} minimal={minimal} />
      <TestRoleSwitcher minimal={minimal} />
      <div
        className={
          minimal
            ? 'mx-auto flex max-w-phone items-center justify-between px-screen py-3'
            : 'mx-auto flex w-full max-w-6xl items-center justify-between px-4 py-3'
        }
      >
        {/* スマートフォン幅で「Bellink」やログアウトが2行に割れないよう、ロゴとボタンは折り返さず、
            縮むのは利用者名だけにする（長い名前は省略し、全体は title で読める） */}
        <div className="flex shrink-0 items-center gap-2">
          <Link
            href="/"
            prefetch={false}
            className="relative whitespace-nowrap text-logo font-bold text-text-primary after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']"
          >
            Bellink
          </Link>
          {!minimal && localD1() && (
            <span className="badge-neutral whitespace-nowrap" title={LOCAL_NOTE}>
              検証環境
              <span className="sr-only">（{LOCAL_NOTE}）</span>
            </span>
          )}
        </div>
        <div className={`flex min-w-0 items-center ${minimal ? 'gap-3' : 'gap-2'}`}>
          {band ? (
            <span
              className="flex min-w-0 items-center gap-2"
              title={`${ROLE_LABEL[role]}として操作中（${band.note}） / ${displayName}`}
            >
              <span
                className={`${band.chip} shrink-0 whitespace-nowrap rounded-badge px-2 py-[2px] text-caption font-bold text-white`}
              >
                {ROLE_LABEL[role]}
                <span className="sr-only">として操作中</span>
              </span>
              {/* スマホでは「式…」のように切れて読めないので、立場の札だけを見せる（氏名は読み上げと title に残す） */}
              <span className="min-w-0 truncate text-caption text-text-muted max-sm:sr-only">
                {displayName}
              </span>
            </span>
          ) : (
            // 新郎新婦側はスマホ幅で氏名を出さない既存の表示のまま（#351 の担当範囲なので変えない）
            <span
              className="hidden min-w-0 truncate text-label text-text-secondary sm:inline"
              title={`${ROLE_LABEL[role]} / ${displayName}`}
            >
              {ROLE_LABEL[role]} / {displayName}
            </span>
          )}
          {role === 'system_admin' && demoMailbox() && (
            <Link href="/dev/mailbox" prefetch={false} className="btn-ghost">
              デモ受信箱
            </Link>
          )}
          {/*
            お知らせ（couple は M05、スタッフは本人宛ての一覧）はナビに項目が無いので、どの画面からも1回で開けるよう
            ヘッダーに置く。アイコンだけだと分かりにくいので読み上げ名を付け、押せる範囲は44pxを確保する。
            スタッフは何件たまっているかで動き方が変わるので、目印ではなく数を出す。
          */}
          {notificationHref && (
            <Link
              href={notificationHref}
              prefetch={false}
              title={notificationLabel}
              className="relative -my-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-button text-text-secondary"
            >
              <svg
                aria-hidden
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M10 5a2 2 0 1 1 4 0a7 7 0 0 1 4 6v3a4 4 0 0 0 2 3h-16a4 4 0 0 0 2 -3v-3a7 7 0 0 1 4 -6" />
                <path d="M9 17v1a3 3 0 0 0 6 0v-1" />
              </svg>
              {unreadCount > 0 &&
                (role === 'couple' ? (
                  <span
                    aria-hidden="true"
                    className="absolute right-2 top-2 inline-block size-2 rounded-full bg-danger ring-2 ring-surface"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="absolute right-0 top-0.5 min-w-5 rounded-badge bg-primary px-1 text-center text-caption font-bold leading-5 text-white ring-2 ring-surface"
                  >
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                ))}
              <span className="sr-only">{notificationLabel}</span>
            </Link>
          )}
          {/* ログアウト後は、その利用者のログイン画面へ戻す */}
          <LogoutButton to={isStaff(role) ? STAFF_LOGIN_PATH : COUPLE_LOGIN_PATH} />
        </div>
      </div>

      {!minimal && isStaff(role) && <StaffNav role={role} />}
    </header>
  );
}
