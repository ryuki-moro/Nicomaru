/**
 * M03 の説明・プランナーコメントの原文／英訳の切り替え（9-11 翻訳補助、Issue #330）。
 *
 * 訳があるのは、プランナーが確認済みにした英訳だけ（7-1）。無いときは原文をそのまま出し、切り替えは出さない。
 * 最初は原文を表示し、訳は押したときだけ出す。訳の下に、AIの翻訳であることと正しいのは原文であることを必ず添える。
 */
'use client';

import { useState } from 'react';

interface Props {
  original: string;
  /** 確認済みの英訳。無ければ null */
  translation: string | null;
  className?: string;
}

export function TranslatableText({ original, translation, className }: Props) {
  const [showTranslation, setShowTranslation] = useState(false);
  if (!translation) return <p className={className}>{original}</p>;

  return (
    <div className={className}>
      <div role="group" aria-label="表示する言語 / Language" className="mb-2 flex gap-2">
        <button
          type="button"
          className={showTranslation ? 'btn-ghost' : 'btn-secondary'}
          aria-pressed={!showTranslation}
          onClick={() => setShowTranslation(false)}
        >
          原文（日本語）
        </button>
        <button
          type="button"
          lang="en"
          className={showTranslation ? 'btn-secondary' : 'btn-ghost'}
          aria-pressed={showTranslation}
          onClick={() => setShowTranslation(true)}
        >
          English (translation)
        </button>
      </div>
      {showTranslation ? (
        <>
          <p lang="en" data-testid="translation-text">
            {translation}
          </p>
          <p className="mt-2 text-label text-text-muted">
            AIによる英語の翻訳です。プランナーが確認していますが、正しい内容は日本語の原文です。
            <span lang="en" className="block">
              This is an AI translation checked by your planner. The Japanese original is the
              correct version.
            </span>
          </p>
        </>
      ) : (
        <p data-testid="original-text">{original}</p>
      )}
    </div>
  );
}
