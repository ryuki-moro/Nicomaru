'use client';

import { useState } from 'react';

import { ErrorSummary } from '@/components/ui/ErrorSummary';
import { ApiCallError, api } from '@/lib/api/client';

interface Result {
  answer: string | null;
  sources: { title: string }[];
  message: string | null;
}

export function FaqForm({ caseId }: { caseId: string }) {
  const [question, setQuestion] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ask = async (event: React.FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      setResult(await api.post<Result>('/api/ai/faq', { caseId, question }));
    } catch (cause) {
      setError(cause instanceof ApiCallError ? cause.message : '回答を取得できませんでした。');
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="space-y-4">
      <form method="post" onSubmit={ask} className="card space-y-3" aria-busy={pending}>
        <label htmlFor="faq-question" className="text-body font-bold text-text-primary">
          聞きたいこと（式場の資料から探します）
        </label>
        <textarea
          id="faq-question"
          className="field"
          rows={3}
          placeholder="例：当日の持ち物は何ですか？ 親族の控室は使えますか？"
          maxLength={200}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <ErrorSummary message={error} />
        <button type="submit" className="btn-primary" disabled={pending || !question.trim()}>
          {pending ? '調べています…' : '質問する'}
        </button>
      </form>
      {result && (
        <section className="card space-y-2" aria-live="polite">
          {result.answer ? (
            <>
              <p className="whitespace-pre-wrap text-body">{result.answer}</p>
              <p className="text-label text-text-muted">
                根拠: {result.sources.map((s) => s.title).join('、')}
                （式場の資料の記載です。最終的な内容は担当プランナーにご確認ください）
              </p>
            </>
          ) : (
            <p className="text-body">{result.message}</p>
          )}
        </section>
      )}
    </div>
  );
}
