/**
 * AI会話の履歴（#806、#811）の D1 側。方針は docs/AI会話.md。
 * 会話は案件単位で、案件へのアクセス権（scope）を確かめてから作成・取得する。
 * 他の案件の会話は存在しないものとして 404 にする。
 */
import {
  AI_CONVERSATION_DAILY_LIMIT,
  AI_CONVERSATION_NO_ANSWER,
  generateAnswer,
  selectEvidence,
  type AskSource,
} from '@/lib/ai/conversationAnswer';
import type { KnowledgeChunk } from '@/lib/ai/faq';
import type { WorkersAiBinding } from '@/lib/ai/workersAi';
import type { AppUser } from '@/lib/auth/session';
import { badRequest, notFound } from '@/lib/errors';
import type { D1Database } from '@cloudflare/workers-types';
import { randomUUID } from 'node:crypto';
import { loadAskContext } from './ask-context';
import { scope } from './cases';
import { AI_HANDOFF_KEY_PREFIX, postMessage, type MessageView } from './messages';

export interface AiConversation {
  id: string;
  case_id: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface AiMessage {
  id: string;
  conversation_id: string;
  role: 'couple' | 'ai';
  body: string;
  sources: AskSource[] | null;
  created_at: string;
  /** 答えられなかった質問・一般の知識の回答に付く。sendable=案件チャットへ送れる、sent=送信済み（#814） */
  handoff: 'sendable' | 'sent' | null;
}

interface AiMessageRow extends Omit<AiMessage, 'sources' | 'handoff'> {
  sources_json: string | null;
}

const handoffKey = (aiMessageId: string) => `${AI_HANDOFF_KEY_PREFIX}${aiMessageId}`;

/** 「担当者に確認します」と返した回答、または一般の知識を出どころに含む回答で、直前が新郎新婦の質問のもの */
const needsPlanner = (
  message: Pick<AiMessage, 'role' | 'body' | 'sources'>,
  previous?: Pick<AiMessage, 'role'>,
) =>
  message.role === 'ai' &&
  previous?.role === 'couple' &&
  (message.sources
    ? message.sources.some((s) => s.kind === 'general')
    : message.body === AI_CONVERSATION_NO_ANSWER);

async function requireCase(db: D1Database, user: AppUser, caseId: string) {
  const owned = await db
    .prepare(`SELECT c.id FROM wedding_cases c WHERE c.id=? AND ${scope}`)
    .bind(caseId, user.id)
    .first<{ id: string }>();
  if (!owned) throw notFound();
}

/** 新郎新婦が自分の案件の会話を作る。 */
export async function createConversation(db: D1Database, user: AppUser, caseId: string) {
  await requireCase(db, user, caseId);
  const id = randomUUID();
  await db
    .prepare('INSERT INTO ai_conversations(id,case_id,created_by) VALUES (?,?,?)')
    .bind(id, caseId, user.id)
    .run();
  return getConversation(db, user, id);
}

/** 案件の会話一覧（新しい順）。 */
export async function listConversations(db: D1Database, user: AppUser, caseId: string) {
  await requireCase(db, user, caseId);
  const rows = await db
    .prepare(
      'SELECT id,case_id,created_by,created_at,updated_at FROM ai_conversations WHERE case_id=? ORDER BY updated_at DESC,id',
    )
    .bind(caseId)
    .all<AiConversation>();
  return rows.results;
}

/** 会話と発言の一覧。アクセスできない案件の会話は 404。 */
export async function getConversation(db: D1Database, user: AppUser, conversationId: string) {
  const conversation = await db
    .prepare(
      `SELECT v.id,v.case_id,v.created_by,v.created_at,v.updated_at
       FROM ai_conversations v JOIN wedding_cases c ON c.id=v.case_id
       WHERE v.id=? AND ${scope}`,
    )
    .bind(conversationId, user.id)
    .first<AiConversation>();
  if (!conversation) throw notFound();
  const rows = await db
    .prepare(
      'SELECT id,conversation_id,role,body,sources_json,created_at FROM ai_messages WHERE conversation_id=? ORDER BY created_at,rowid',
    )
    .bind(conversationId)
    .all<AiMessageRow>();
  const sent = await db
    .prepare('SELECT dedupe_key FROM case_messages WHERE case_id=? AND dedupe_key LIKE ?')
    .bind(conversation.case_id, `${AI_HANDOFF_KEY_PREFIX}%`)
    .all<{ dedupe_key: string }>();
  const sentKeys = new Set(sent.results.map((r) => r.dedupe_key));
  const messages: AiMessage[] = [];
  for (const { sources_json, ...row } of rows.results) {
    // 古い形式（kind なしの {title, knowledgeId}）は資料の出どころとして読む
    const sources: AskSource[] | null = sources_json
      ? JSON.parse(sources_json).map((s: AskSource | { title: string; knowledgeId: string }) =>
          'kind' in s ? s : { kind: 'knowledge', knowledgeId: s.knowledgeId, title: s.title },
        )
      : null;
    const message = { ...row, sources, handoff: null as AiMessage['handoff'] };
    if (needsPlanner(message, messages.at(-1)))
      message.handoff = sentKeys.has(handoffKey(row.id)) ? 'sent' : 'sendable';
    messages.push(message);
  }
  return { ...conversation, messages };
}

/** 発言を保存し、会話の更新日時を進める。回答の生成（#812）から使う。 */
export async function appendMessage(
  db: D1Database,
  user: AppUser,
  conversationId: string,
  input: { role: 'couple' | 'ai'; body: string; sources?: AiMessage['sources'] },
) {
  const conversation = await getConversation(db, user, conversationId);
  const id = randomUUID();
  await db.batch([
    db
      .prepare(
        'INSERT INTO ai_messages(id,conversation_id,role,body,sources_json) VALUES (?,?,?,?,?)',
      )
      .bind(
        id,
        conversation.id,
        input.role,
        input.body,
        input.sources ? JSON.stringify(input.sources) : null,
      ),
    db
      .prepare('UPDATE ai_conversations SET updated_at=CURRENT_TIMESTAMP WHERE id=?')
      .bind(conversation.id),
  ]);
  return id;
}

/**
 * 新郎新婦の質問に、案件のデータ・自式場の有効な資料・直近の履歴から答え、質問と回答を会話に保存する（#812、#893）。
 * 毎回生成する。出どころを示せない・答えない条件に当たる・1日の上限を超えたときは「担当者に確認します」を返す。
 * AIが使えない・失敗したときは何も保存せず status=unavailable を返し、他の機能には影響させない。
 */
export async function askConversation(
  db: D1Database,
  ai: WorkersAiBinding | undefined,
  user: AppUser,
  conversationId: string,
  question: string,
) {
  const conversation = await getConversation(db, user, conversationId);
  const venue = await db
    .prepare('SELECT venue_id FROM wedding_cases WHERE id=?')
    .bind(conversation.case_id)
    .first<{ venue_id: string }>();
  const today = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM ai_messages m JOIN ai_conversations v ON v.id=m.conversation_id
       WHERE v.case_id=? AND m.role='couple' AND date(m.created_at)=date('now')`,
    )
    .bind(conversation.case_id)
    .first<{ n: number }>();
  const chunks = await db
    .prepare('SELECT id,title,body FROM venue_knowledge WHERE venue_id=? AND active=1')
    .bind(venue!.venue_id)
    .all<KnowledgeChunk>();

  const previousQuestion = conversation.messages.filter((m) => m.role === 'couple').at(-1)?.body;
  const evidence = selectEvidence(question, previousQuestion, chunks.results);
  let reply: Awaited<ReturnType<typeof generateAnswer>> = null;
  if (today!.n < AI_CONVERSATION_DAILY_LIMIT) {
    if (!ai) return { status: 'unavailable' as const };
    try {
      const context = await loadAskContext(db, user, conversation.case_id);
      reply = await generateAnswer(ai, question, conversation.messages, evidence, context);
    } catch (error) {
      // 質問や回答の本文は出さない（7-4）
      console.warn('[ai-conversation] 生成に失敗しました', {
        conversationId,
        reason: error instanceof Error ? error.name : 'unknown',
      });
      return { status: 'unavailable' as const };
    }
  }
  const body = reply?.answer ?? AI_CONVERSATION_NO_ANSWER;
  // 質問と回答は1回で保存する（片方だけ残さない）
  const insert = db.prepare(
    'INSERT INTO ai_messages(id,conversation_id,role,body,sources_json) VALUES (?,?,?,?,?)',
  );
  await db.batch([
    insert.bind(randomUUID(), conversationId, 'couple', question, null),
    insert.bind(
      randomUUID(),
      conversationId,
      'ai',
      body,
      reply ? JSON.stringify(reply.sources) : null,
    ),
    db
      .prepare('UPDATE ai_conversations SET updated_at=CURRENT_TIMESTAMP WHERE id=?')
      .bind(conversationId),
  ]);
  return { status: reply ? ('answered' as const) : ('no_answer' as const), body };
}

/**
 * 答えられなかった質問を、元の文面のまま案件チャットへ送る（#814）。
 * 会話が自分の案件のもので、指定の回答が「担当者に確認します」または一般の知識の回答で、直前が質問のときだけ送れる。
 * 同じ回答からの二重送信は 409。取り消した後は送り直せる。
 */
export async function handoffToChat(
  db: D1Database,
  user: AppUser,
  conversationId: string,
  aiMessageId: string,
): Promise<MessageView> {
  if (user.role !== 'couple') throw notFound();
  const conversation = await getConversation(db, user, conversationId);
  const index = conversation.messages.findIndex((m) => m.id === aiMessageId);
  if (index < 0) throw notFound();
  const answer = conversation.messages[index];
  if (!answer.handoff)
    throw badRequest([{ field: 'messageId', reason: '答えられなかった質問ではありません' }]);
  return postMessage(
    db,
    user,
    conversation.case_id,
    conversation.messages[index - 1].body,
    [],
    handoffKey(answer.id),
  );
}
