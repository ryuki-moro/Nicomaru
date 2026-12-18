'use client';

/**
 * K02 案件詳細の冒頭（この案件の操作・基本情報）。
 *
 * スマートフォンでは、案件名のあとにボタン4個（2段）と基本情報10項目の1列が続き、
 * 毎日見る「やること」まで約1.5画面かかっていた（docs/ui-review/info-load 中-8）。
 * そこで 640px 未満だけ次のように畳む。PC（sm 以上）の見た目は変えない。
 *   - 操作: 主ボタン「準備シートを開く」1つと「その他の操作」。押すと残りが並ぶ。
 *     チャットに未読があるときは、畳んでいても気づけるよう「その他の操作」にも件数を出す
 *   - 基本情報: 挙式日・人数・プラン種別・やることの進捗の4項目を2列で先に出し、
 *     残り（案件番号・状態・新郎新婦・担当）は「詳しく見る」で開く
 */
import Link from '@/components/Link';
import { useId, useState } from 'react';

import { UnreadBadge } from '@/components/chat/UnreadBadge';

export function CaseActions({
  caseId,
  editHref,
  isAdmin,
  chatUnread,
  demoMemo = false,
}: {
  caseId: string;
  /** 編集（K04）へのリンク。一覧の検索条件を載せて渡す（#394） */
  editHref: string;
  isAdmin: boolean;
  /** この案件のチャットの未読件数 */
  chatUnread: number;
  /** npm run demo だけ: 発表用の打ち合わせメモを入力済みで開く（貼り付けの手間を省く） */
  demoMemo?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const moreId = useId();
  return (
    <nav aria-label="この案件の操作" className="flex flex-wrap items-center gap-2">
      {/* 4-3 K02 のボタン「打ち合わせ前準備シート（D03、Phase 2）」 */}
      <Link href={`/cases/${caseId}/sheet`} className="btn-primary w-auto px-5 text-center">
        準備シートを開く
      </Link>
      <button
        type="button"
        className="btn-ghost sm:hidden"
        aria-expanded={open}
        aria-controls={moreId}
        onClick={() => setOpen((prev) => !prev)}
      >
        その他の操作
        {!open && <UnreadBadge count={chatUnread} />}
        <span aria-hidden="true" className={`ml-1 inline-block ${open ? 'rotate-180' : ''}`}>
          ▾
        </span>
      </button>
      <div
        id={moreId}
        className={`${open ? 'flex' : 'hidden'} w-full flex-wrap items-center gap-2 sm:flex sm:w-auto sm:flex-1`}
      >
        {/* 4-3 D05 打ち合わせ記録・宿題起票（Phase 3）。
            D04 フォロー記録が「連絡したこと」、こちらが「決まったこと」 */}
        <Link
          href={`/cases/${caseId}/meeting-notes${demoMemo ? '?memo=demo' : ''}`}
          className="btn-secondary w-auto px-5 text-center"
        >
          打ち合わせ記録
        </Link>
        <Link href={`/cases/${caseId}/chat`} className="btn-secondary w-auto px-5 text-center">
          チャット
          <UnreadBadge count={chatUnread} />
        </Link>
        <Link href={`/cases/${caseId}/ai`} className="btn-ghost">
          AIの会話
        </Link>
        <Link href={`/cases/${caseId}/follow`} className="btn-ghost">
          フォロー記録
        </Link>
        <Link href={editHref} className="btn-ghost">
          編集
        </Link>
        {isAdmin && (
          <Link
            href={`/cases/${caseId}/archive`}
            className="btn-ghost border-transparent bg-transparent text-text-muted sm:ml-auto"
          >
            アーカイブ
          </Link>
        )}
      </div>
    </nav>
  );
}

export interface BasicInfoItem {
  label: string;
  value: string;
  /** 値の後ろに薄く添える補足（メールアドレスなど） */
  note?: string;
  /** 値の下に出す注意（登録した人数と出欠回答の食い違いなど） */
  warn?: string;
  /** スマートフォンでも最初から出す項目 */
  essential?: boolean;
}

export function CaseBasicInfo({ items }: { items: BasicInfoItem[] }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const hiddenCount = items.filter((item) => !item.essential).length;
  // dl とボタンを1つの要素に包む。ばらばらに置くと、PC で隠したボタンが親の space-y の
  // 「最後の子」になり、dl の下に余白が付いてしまう
  return (
    <div>
      <dl id={listId} className="grid grid-cols-2 gap-x-4 gap-y-2 text-body">
        {items.map((item) => (
          <div
            key={item.label}
            // スマホでは要の4項目を先頭に寄せ、残りは開いたときだけ出す。sm 以上は並びも表示も元のまま
            className={
              item.essential
                ? 'max-sm:order-first'
                : `${open ? '' : 'max-sm:hidden'} max-sm:col-span-2`
            }
          >
            <dt className="text-caption text-text-muted">{item.label}</dt>
            <dd className="[overflow-wrap:anywhere]">
              {item.value}
              {item.note ? <span className="text-text-muted">　{item.note}</span> : null}
              {item.warn ? (
                <span role="status" className="badge-warning ml-2">
                  {item.warn}
                </span>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
      {hiddenCount > 0 && (
        <button
          type="button"
          className="btn-ghost mt-2 sm:hidden"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((prev) => !prev)}
        >
          {open ? '閉じる' : `詳しく見る（ほか${hiddenCount}項目）`}
        </button>
      )}
    </div>
  );
}
