'use client';

import { useState } from 'react';

import { ErrorSummary } from '@/components/ui/ErrorSummary';
import { ApiCallError, api } from '@/lib/api/client';
import type { AiMessage } from '@/lib/d1/ai-conversations';
import { AI_CONVERSATION_QUESTION_MAX } from '@/lib/ai/conversationAnswer';

export function AiChat({
  caseId,
  initialConversationId,
  initialMessages,
}: {
  caseId: string;
  initialConversationId: string | null;
  initialMessages: AiMessage[];
}) {
  const [conversationId, setConversationId] = useState(initialConversationId);
  const [messages, setMessages] = useState(initialMessages);
  const [question, setQuestion] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ message: string; unavailable: boolean } | null>(null);

  const [handoffError, setHandoffError] = useState<string | null>(null);

  const refresh = async (id: string) =>
    setMessages((await api.get<{ messages: AiMessage[] }>(`/api/ai/conversations/${id}`)).messages);

  const handoff = async (messageId: string) => {
    setHandoffError(null);
    try {
      await api.post(`/api/ai/conversations/${conversationId}/handoff`, { messageId });
      await refresh(conversationId!);
    } catch (cause) {
      setHandoffError(
        cause instanceof ApiCallError ? cause.message : '案件チャットへ送れませんでした。',
      );
    }
  };

  const ask = async (event: React.FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const id =
        conversationId ?? (await api.post<{ id: string }>('/api/ai/conversations', { caseId })).id;
      setConversationId(id);
      await api.post(`/api/ai/conversations/${id}/messages`, { question });
      // 保存済みなので、履歴の取得に失敗しても同じ質問を再送させない
      setQuestion('');
      await refresh(id);
    } catch (cause) {
      setError(
        cause instanceof ApiCallError
          ? { message: cause.message, unavailable: cause.status === 503 }
          : { message: '回答を取得できませんでした。', unavailable: false },
      );
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="space-y-4">
      {messages.length > 0 && (
        <ul className="space-y-2" aria-label="会話の履歴">
          {messages.map((m) => (
            <li
              key={m.id}
              className={
                m.role === 'couple'
                  ? 'card ml-8 whitespace-pre-wrap text-body'
                  : 'card mr-8 space-y-1 bg-surface-muted'
              }
            >
              <p className="whitespace-pre-wrap text-body">{m.body}</p>
              {m.sources && (
                <p className="text-label text-text-muted">
                  根拠: {m.sources.map((s) => s.title).join('、')}
                </p>
              )}
              {m.handoff === 'sendable' && (
                <button type="button" className="btn-secondary" onClick={() => void handoff(m.id)}>
                  この質問を担当者に送る
                </button>
              )}
              {m.handoff === 'sent' && (
                <p className="text-label text-text-muted">案件チャットに送りました</p>
              )}
            </li>
          ))}
        </ul>
      )}
      <ErrorSummary message={handoffError} />
      <form method="post" onSubmit={ask} className="card space-y-3" aria-busy={pending}>
        <label htmlFor="ai-question" className="text-body font-bold text-text-primary">
          聞きたいこと
        </label>
        <textarea
          id="ai-question"
          className="field"
          rows={3}
          maxLength={AI_CONVERSATION_QUESTION_MAX}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
        {error?.unavailable ? (
          <div role="alert" className="banner-warning">
            <span>{error.message}</span>
          </div>
        ) : (
          <ErrorSummary message={error?.message ?? null} />
        )}
        <button type="submit" className="btn-primary" disabled={pending || !question.trim()}>
          {pending ? '調べています…' : '質問する'}
        </button>
      </form>
    </div>
  );
}
