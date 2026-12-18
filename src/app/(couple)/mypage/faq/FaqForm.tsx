'use client';

import { useState } from 'react';

import { ErrorSummary } from '@/components/ui/ErrorSummary';
import { ApiCallError, api } from '@/lib/api/client';

interface Result {
  question: string;
  answer: string | null;
  sources: { title: string }[];
  message: string | null;
}

export function FaqForm({ caseId }: { caseId: string }) {
  const [question, setQuestion] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [handoff, setHandoff] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [handoffError, setHandoffError] = useState<string | null>(null);

  const ask = async (event: React.FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);
    setHandoff('idle');
    setHandoffError(null);
    try {
      const asked = question.trim();
      const answer = await api.post<Omit<Result, 'question'>>('/api/ai/faq', {
        caseId,
        question: asked,
      });
      setResult({ ...answer, question: asked });
    } catch (cause) {
      setError(cause instanceof ApiCallError ? cause.message : '回答を取得できませんでした。');
    } finally {
      setPending(false);
    }
  };

  // 答えが無かった質問を案件チャットへ送る（#874）
  const sendToPlanner = async (asked: string) => {
    setHandoff('sending');
    setHandoffError(null);
    try {
      await api.post('/api/ai/faq/handoff', { caseId, question: asked });
      setHandoff('sent');
    } catch (cause) {
      setHandoff('idle');
      setHandoffError(
        cause instanceof ApiCallError ? cause.message : '案件チャットへ送れませんでした。',
      );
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
            <>
              <p className="text-body">{result.message}</p>
              {handoff === 'sent' ? (
                <p className="text-label text-text-muted">案件チャットに送りました</p>
              ) : (
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={handoff === 'sending'}
                  onClick={() => void sendToPlanner(result.question)}
                >
                  {handoff === 'sending' ? '送っています…' : 'この質問を担当者に送る'}
                </button>
              )}
              <ErrorSummary message={handoffError} />
            </>
          )}
        </section>
      )}
    </div>
  );
}
