import type { ChoiceDetail } from '@/lib/choice-details';

/**
 * 選択肢の中身（料理コースの品目、引出物の内容など）と、カタログなどへのリンク。
 * 新郎新婦の選ぶ画面・提出後の確認、プランナーの提出物確認で共通に使う。
 */
export function ChoiceDetailView({ detail, id }: { detail: ChoiceDetail; id?: string }) {
  return (
    <div id={id} className="text-caption text-text-secondary">
      {detail.description && <p className="whitespace-pre-line">{detail.description}</p>}
      {detail.url && (
        <a
          href={detail.url}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-1 inline-block text-primary underline"
        >
          詳しい内容を見る（別のサイトが開きます）
          <span className="sr-only">（新しいタブで開きます）</span>
        </a>
      )}
    </div>
  );
}
