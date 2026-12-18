/**
 * FAQ一次回答（9-7）の D1 側。資料（venue_knowledge）の登録と、案件の式場の資料に基づく回答。
 * 資料は式場単位。回答は案件へのアクセス権（scope）を確かめてから、その案件の式場の資料だけを引く。
 * 答えが無かった質問は、新郎新婦が案件チャットへ送れる（#874）。
 */
import type { AppUser } from '@/lib/auth/session';
import { answerFromKnowledge, type KnowledgeChunk } from '@/lib/ai/faq';
import { badRequest, notFound } from '@/lib/errors';
import type { D1Database } from '@cloudflare/workers-types';
import { randomUUID } from 'node:crypto';
import { scope } from './cases';
import { AI_HANDOFF_KEY_PREFIX, postMessage, type MessageView } from './messages';

interface KnowledgeRow extends KnowledgeChunk {
  active: number;
  created_at: string;
  updated_at: string;
}

/** 式場の admin だけが資料を扱う。venueId は利用者のプロフィールから取る（引数で受けない）。 */
export async function listKnowledge(db: D1Database, admin: Pick<AppUser, 'venueId'>) {
  const rows = await db
    .prepare(
      'SELECT id,title,body,active,created_at,updated_at FROM venue_knowledge WHERE venue_id=? ORDER BY created_at DESC,id',
    )
    .bind(admin.venueId)
    .all<KnowledgeRow>();
  return rows.results.map((r) => ({ ...r, active: r.active === 1 }));
}

export async function createKnowledge(
  db: D1Database,
  admin: Pick<AppUser, 'id' | 'venueId'>,
  input: { title: string; body: string },
) {
  const id = randomUUID();
  await db
    .prepare('INSERT INTO venue_knowledge(id,venue_id,title,body,created_by) VALUES (?,?,?,?,?)')
    .bind(id, admin.venueId, input.title, input.body, admin.id)
    .run();
  return id;
}

export async function updateKnowledge(
  db: D1Database,
  admin: Pick<AppUser, 'venueId'>,
  id: string,
  input: { title?: string; body?: string; active?: boolean },
) {
  const result = await db
    .prepare(
      'UPDATE venue_knowledge SET title=COALESCE(?,title),body=COALESCE(?,body),active=COALESCE(?,active),updated_at=CURRENT_TIMESTAMP WHERE id=? AND venue_id=?',
    )
    .bind(
      input.title ?? null,
      input.body ?? null,
      input.active === undefined ? null : Number(input.active),
      id,
      admin.venueId,
    )
    .run();
  if (!result.meta.changes) throw notFound();
}

/** 案件にアクセスできる利用者（couple・planner・admin）の質問に、その式場の有効な資料だけで答える。 */
export async function askFaq(db: D1Database, user: AppUser, caseId: string, question: string) {
  const owned = await db
    .prepare(`SELECT c.venue_id FROM wedding_cases c WHERE c.id=? AND ${scope}`)
    .bind(caseId, user.id)
    .first<{ venue_id: string }>();
  if (!owned) throw notFound();
  const chunks = await db
    .prepare('SELECT id,title,body FROM venue_knowledge WHERE venue_id=? AND active=1')
    .bind(owned.venue_id)
    .all<KnowledgeChunk>();
  return answerFromKnowledge(question, chunks.results);
}

/**
 * 資料に答えが無かった質問を、元の文面のまま案件チャットへ送る（#874）。
 * 送れるのは新郎新婦だけで、送る直前に答え直して答えが無いときに限る。
 * dedupe_key に AI会話と同じ接頭辞を付け、チャットで引き継ぎの印を出す（#814）。
 */
export async function handoffFaqToChat(
  db: D1Database,
  user: AppUser,
  caseId: string,
  question: string,
): Promise<MessageView> {
  if (user.role !== 'couple') throw notFound();
  if ((await askFaq(db, user, caseId, question)).answer)
    throw badRequest([{ field: 'question', reason: '資料に答えがある質問です' }]);
  return postMessage(db, user, caseId, question, [], `${AI_HANDOFF_KEY_PREFIX}faq:${randomUUID()}`);
}
