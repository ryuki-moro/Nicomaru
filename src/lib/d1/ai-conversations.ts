/**
 * AI会話の履歴（#806、#811）の D1 側。方針は docs/AI会話.md。
 * 会話は案件単位で、案件へのアクセス権（scope）を確かめてから作成・取得する。
 * 他の案件の会話は存在しないものとして 404 にする。
 */
import type { AppUser } from '@/lib/auth/session';
import { notFound } from '@/lib/errors';
import type { D1Database } from '@cloudflare/workers-types';
import { randomUUID } from 'node:crypto';
import { scope } from './cases';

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
  sources: { title: string; knowledgeId: string }[] | null;
  created_at: string;
}

interface AiMessageRow extends Omit<AiMessage, 'sources'> {
  sources_json: string | null;
}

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
  const messages: AiMessage[] = rows.results.map(({ sources_json, ...row }) => ({
    ...row,
    sources: sources_json ? JSON.parse(sources_json) : null,
  }));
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
