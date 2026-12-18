'use client';

import Link from '@/components/Link';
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

  const [handoffPendingId, setHandoffPendingId] = useState<string | null>(null);
  const [handoffError, setHandoffError] = useState<string | null>(null);

  const refresh = async (id: string) =>
    setMessages((await api.get<{ messages: AiMessage[] }>(`/api/ai/conversations/${id}`)).messages);

  const handoff = async (messageId: string) => {
    if (handoffPendingId !== null) return;
    setHandoffPendingId(messageId);
    setHandoffError(null);
    try {
      await api.post(`/api/ai/conversations/${conversationId}/handoff`, { messageId });
      await refresh(conversationId!);
    } catch (cause) {
      setHandoffError(
        cause instanceof ApiCallError ? cause.message : '案件チャットへ送れませんでした。',
      );
    } finally {
      setHandoffPendingId(null);
    }
  };

  const submitQuestion = async () => {
    if (pending || !question.trim()) return;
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

  const ask = (event: React.FormEvent) => {
    event.preventDefault();
    void submitQuestion();
  };

  return (
    <div className="space-y-4">
      {messages.length > 0 && (
        <ul className="card space-y-3 bg-field-filled-bg" aria-label="会話の履歴">
          {messages.map((m) => (
            <li
              key={m.id}
              className={`flex flex-col ${m.role === 'couple' ? 'items-end' : 'items-start'}`}
            >
              <p className="mb-1 text-label text-text-muted">
                {m.role === 'couple' ? 'あなた' : 'AI'}
              </p>
              {m.role === 'couple' ? (
                <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-card bg-primary px-3 py-2 text-body text-white">
                  {m.body}
                </p>
              ) : (
                <div className="max-w-[85%] space-y-2 rounded-card border border-border-light bg-surface px-3 py-2 text-text-primary">
                  <p className="whitespace-pre-wrap break-words text-body">{m.body}</p>
                  {m.sources && m.sources.length > 0 && (
                    <p className="text-label text-text-muted">
                      根拠: {m.sources.map((s) => s.title).join('、')}
                    </p>
                  )}
                  {m.handoff === 'sendable' && (
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={handoffPendingId !== null}
                      onClick={() => void handoff(m.id)}
                    >
                      {handoffPendingId === m.id ? '送信中…' : 'この質問を担当者に送る'}
                    </button>
                  )}
                  {m.handoff === 'sent' && (
                    <div className="space-y-1">
                      <p className="text-label text-text-muted">案件チャットに送りました</p>
                      <Link href="/mypage/chat" prefetch={false} className="btn-ghost">
                        案件チャットを開く
                      </Link>
                    </div>
                  )}
                </div>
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
          placeholder="例：当日の持ち物は何ですか？ 親族の控室は使えますか？"
          maxLength={AI_CONVERSATION_QUESTION_MAX}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              (event.ctrlKey || event.metaKey) &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              void submitQuestion();
            }
          }}
          aria-describedby="ai-question-hint"
        />
        <p id="ai-question-hint" className="text-label text-text-muted">
          {question.length} / {AI_CONVERSATION_QUESTION_MAX}字
          <span className="hidden sm:inline"> ・ Ctrl+Enter でも質問できます</span>
        </p>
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
