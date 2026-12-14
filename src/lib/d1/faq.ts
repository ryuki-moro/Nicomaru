/**
 * FAQ一次回答（9-7）の D1 側。資料（venue_knowledge）の登録と、案件の式場の資料に基づく回答。
 * 資料は式場単位。回答は案件へのアクセス権（scope）を確かめてから、その案件の式場の資料だけを引く。
 */
import type { AppUser } from '@/lib/auth/session';
import { EMBEDDING_BATCH, EMBEDDING_MODEL, embedTexts } from '@/lib/ai/embedding';
import { answerFromKnowledge, type KnowledgeChunk } from '@/lib/ai/faq';
import type { WorkersAiBinding } from '@/lib/ai/workersAi';
import { notFound } from '@/lib/errors';
import type { D1Database } from '@cloudflare/workers-types';
import { randomUUID } from 'node:crypto';
import { scope } from './cases';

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
      // 文面が変わったら埋め込みは古くなるので消す（次の質問で作り直される）。無効化だけなら残す。
      'UPDATE venue_knowledge SET title=COALESCE(?,title),body=COALESCE(?,body),active=COALESCE(?,active),embedding=CASE WHEN ? OR ? THEN NULL ELSE embedding END,updated_at=CURRENT_TIMESTAMP WHERE id=? AND venue_id=?',
    )
    .bind(
      input.title ?? null,
      input.body ?? null,
      input.active === undefined ? null : Number(input.active),
      Number(input.title !== undefined),
      Number(input.body !== undefined),
      id,
      admin.venueId,
    )
    .run();
  if (!result.meta.changes) throw notFound();
}

/**
 * 案件にアクセスできる利用者（couple・planner・admin）の質問に、その式場の有効な資料だけで答える。
 * ai があれば埋め込み検索も使う。埋め込みの無い資料はこの質問に便乗して作る。AI が失敗したら2文字組だけで答える。
 */
export async function askFaq(
  db: D1Database,
  user: AppUser,
  caseId: string,
  question: string,
  ai?: WorkersAiBinding,
) {
  const owned = await db
    .prepare(`SELECT c.venue_id FROM wedding_cases c WHERE c.id=? AND ${scope}`)
    .bind(caseId, user.id)
    .first<{ venue_id: string }>();
  if (!owned) throw notFound();
  const rows = (
    await db
      .prepare(
        'SELECT id,title,body,embedding,embedding_model FROM venue_knowledge WHERE venue_id=? AND active=1',
      )
      .bind(owned.venue_id)
      .all<KnowledgeChunk & { embedding: string | null; embedding_model: string | null }>()
  ).results;
  const chunks: KnowledgeChunk[] = rows.map((r) => ({
    id: r.id,
    title: r.title,
    body: r.body,
    embedding:
      r.embedding && r.embedding_model === EMBEDDING_MODEL ? JSON.parse(r.embedding) : null,
  }));
  if (!ai || !chunks.length) return answerFromKnowledge(question, chunks);
  const stale = chunks.filter((c) => !c.embedding).slice(0, EMBEDDING_BATCH - 1);
  try {
    const [questionVector, ...vectors] = await embedTexts(ai, [
      question,
      ...stale.map((c) => `${c.title}\n${c.body}`),
    ]);
    stale.forEach((c, i) => (c.embedding = vectors[i]));
    if (stale.length)
      await db.batch(
        stale.map((c) =>
          db
            .prepare(
              'UPDATE venue_knowledge SET embedding=?,embedding_model=? WHERE id=? AND title=? AND body=?',
            )
            .bind(JSON.stringify(c.embedding), EMBEDDING_MODEL, c.id, c.title, c.body),
        ),
      );
    return answerFromKnowledge(question, chunks, questionVector);
  } catch (error) {
    // 資料や質問の本文は出さない（7-4）
    console.warn('[faq] 埋め込み検索に失敗したため2文字組だけで答えます', error);
    return answerFromKnowledge(question, chunks);
  }
}
