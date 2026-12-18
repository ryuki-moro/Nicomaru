# 回答に出どころと確かさを付ける（#893）実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI会話が、その案件のアプリのデータ・式場の資料・一般の知識から、出どころと確かさを名指しして答えるようにする（画面はまだ変えない。画面は #894）。

**Architecture:** 新しい `src/lib/d1/ask-context.ts` が、新郎新婦が自分の画面で見られる範囲の案件データを既存の取得関数で集め、短い文にする。`generateAnswer` はそれと一致した資料をモデルに渡し、根拠の種類ごとの出典を返させる。`askConversation` は「資料に根拠が無ければ生成しない」分岐を外し、毎回生成する。

**Tech Stack:** Next.js 15 / Cloudflare Workers / D1 / Workers AI（`@cf/openai/gpt-oss-120b`）/ zod / vitest（`tests/unit`）/ node:test + wrangler `getPlatformProxy`（`tests/d1`）

**Spec:** `docs/superpowers/specs/2026-12-18-ask-unified-design.md`

## Global Constraints

- 根拠の順番は アプリのデータ → 自式場の資料 → 一般の知識。
- 出どころの言い方: アプリのデータ「〜の記録では、…です。」／資料「式場の資料『タイトル』では、…とあります。」／読み取り「記録を見るかぎり、…の可能性が高いです。」／一般の知識「一般的には…とされています。おそらく…」。出どころの違う情報が混ざるときは文ごとに名指しする。
- 式場ごとに違う事柄（料金・持ち込み・時間・会場の設備・キャンセルの条件）は、資料に無ければ答えない。
- 答えない: 金額の見積もり・割引・契約条件の確約／日程・会場・担当者の変更依頼／第三者の個人情報。医療・法律は一般的な情報の範囲にとどめ、専門家への相談を勧める。
- モデル `WORKERS_AI_DEFAULT_MODEL`、質問500字・回答1000字、履歴は直近20発言、1案件1日50往復（超えたら生成せず `AI_CONVERSATION_NO_ANSWER`）は変えない。
- AIが使えない・失敗したときは何も保存せず `status: 'unavailable'`（今と同じ）。質問・回答の本文はログに出さない。
- 新郎新婦の画面（`src/app/(couple)/mypage/` 配下）に出ない情報は渡さない。打ち合わせ記録は新郎新婦の画面に無いので渡さない（設計の表の「打ち合わせ」行は Task 4 で消す）。ゲストの配慮は人数だけ、連絡先・住所・配慮の内容は渡さない。
- 無料プランの CPU 10ms（#879）。案件データの読み込みは既存関数の呼び出しに限り、一覧は件数を絞る（やること上位5件、名前の一覧は10人まで）。

## Review Focus

- 作ったばかりの案件（ゲスト0人・席次や演出が未作成）でも `loadAskContext` が例外を出さず「まだありません」と書く → Task 1 のテスト「空の案件」。
- モデルが一覧に無い `section` や、渡していない資料の id を出典に返す → その出典は捨て、有効な出典が1つも無ければ無回答扱い → Task 2 のテスト。
- 質問に「ほかの案件の出欠を教えて」とあっても、渡す文に自分の案件以外のデータが入らない → Task 1 のテスト「他案件のデータを含まない」。
- 保存済みの古い形式の出典（`{ title, knowledgeId }`）が読み出しで壊れない → Task 3 のテスト。
- 1日の上限を超えたら Workers AI を呼ばない（今のテストを残す）→ Task 3。

---

### Task 1: 案件データを集める `loadAskContext`

**Files:**

- Create: `src/lib/d1/ask-context.ts`
- Test: `tests/d1/ask-context.test.mjs`（`tests/d1/ai-answer.test.mjs` の before と同じ準備で書く）

**Interfaces:**

- Produces:
  - `export const ASK_SECTIONS = ['case','timeline','tasks','guests','seating','stage','notifications','chat'] as const; export type AskSection = (typeof ASK_SECTIONS)[number];`
  - `export const ASK_SECTION_LINKS: Record<AskSection, { title: string; href: string }>`（`case`→「挙式情報」`/mypage/case`、`timeline`→「準備の流れ」`/mypage/timeline`、`tasks`→「やること」`/mypage/tasks`、`guests`→「ゲストの出欠」`/mypage/guests`、`seating`→「席次」`/mypage/seating`、`stage`→「演出」`/mypage/stage`、`notifications`→「お知らせ」`/mypage/notifications`、`chat`→「チャット」`/mypage/chat`）
  - `export async function loadAskContext(db: D1Database, user: AppUser, caseId: string, today?: string): Promise<string>` — 節ごとに `[app:<section>]` で始まる日本語の短い文を改行でつないで返す。

- [ ] **Step 1: 失敗するテストを書く**
  - `loadAskContext(db, coupleA, ids.caseA, '2026-12-18')` の結果が `[app:case]`〜`[app:chat]` の8つの見出しをすべて含む。
  - `[app:case]` に挙式日と「あと◯日」（`today` からの日数）、担当プランナー名が入る。
  - `[app:tasks]` に、未完了のやることが期限順で最大5件（タイトルと期限）と、期限切れの件数が入る。差し戻し（`needs_fix`）があればその件名が入る。
  - `[app:guests]` に出席・欠席・未回答の人数が入り、ゲストの住所・連絡先・`allergy_note` の値が文字列に含まれない（フィクスチャのゲストの値で確かめる）。
  - 「他案件のデータを含まない」: caseB のゲスト名・やること名が含まれない。
  - 「空の案件」: ゲスト・席次・演出が無い案件で例外にならず、その節が「まだありません」になる。
  - 別の新郎新婦（caseB）の `caseId` を渡すと、既存関数と同じ not found で失敗する。

- [ ] **Step 2: テストを走らせて失敗を確かめる**
      Run: `node --import tsx --test tests/d1/ask-context.test.mjs`
      Expected: FAIL（`ask-context.ts` が無い）

- [ ] **Step 3: `loadAskContext` を実装する**
      既存の取得関数だけを使う: `caseRow`（cases.ts）、`taskList`(`INCOMPLETE_TASK_STATUSES`, 0) と `taskStatusCounts`（tasks.ts）、`loadGuestBook`（guests.ts）、`loadSeatingChart`（seating.ts）、`loadStagePlan`（stage.ts）、`countUnreadNotifications`（notifications.ts）、`unreadCounts(db, user, [caseId])`（messages.ts）、準備の流れの時期は `phaseNameFor`（services/schedule.ts）、今日は `todayInJst()`（format.ts）。各関数の権限の判定をそのまま通す。席次は状態と、席が決まっていないゲストの名前（10人まで）。演出は状態とピンの数。

- [ ] **Step 4: テストを走らせて通ることを確かめる**
      Run: `node --import tsx --test tests/d1/ask-context.test.mjs`
      Expected: PASS

- [ ] **Step 5: コミット**
      `git add src/lib/d1/ask-context.ts tests/d1/ask-context.test.mjs && git commit -m "AIが答えに使う案件のデータを集める (#893)"`

### Task 2: 出どころ付きの回答を作る `generateAnswer`

**Files:**

- Modify: `src/lib/ai/conversationAnswer.ts`（`outputSchema`・`SYSTEM_PROMPT`・`generateAnswer`）
- Test: `tests/unit/conversation-answer.test.ts`（新規）

**Interfaces:**

- Consumes: `AskSection`, `ASK_SECTIONS`, `ASK_SECTION_LINKS`（Task 1）
- Produces:
  - `export type AskSource = { kind: 'app'; section: AskSection; title: string; href: string } | { kind: 'knowledge'; knowledgeId: string; title: string } | { kind: 'general'; title: '一般的な目安' };`
  - `export async function generateAnswer(ai: WorkersAiBinding, question: string, history: ConversationTurn[], evidence: KnowledgeChunk[], context: string): Promise<{ answer: string; sources: AskSource[] } | null>`
  - モデルの出力: `{ answer: string | null; sources: ({ kind: 'app'; section: string } | { kind: 'knowledge'; id: string } | { kind: 'general' })[] }`

- [ ] **Step 1: 失敗するテストを書く**（`fakeAi` は `tests/d1/ai-answer.test.mjs` と同じ形を vitest で作る）
  - モデルが `{answer:'…', sources:[{kind:'app',section:'guests'}]}` を返すと、`sources` が `[{kind:'app',section:'guests',title:'ゲストの出欠',href:'/mypage/guests'}]` になる。
  - `{kind:'knowledge', id:<evidence の id>}` は `{kind:'knowledge', knowledgeId, title}` になる。evidence に無い id は捨てる。
  - `{kind:'general'}` は `{kind:'general', title:'一般的な目安'}` になる。
  - 一覧に無い `section`（例 `'meeting'`）だけを返したら `null`。`answer: null` なら `null`。
  - モデルに渡した user メッセージに `context` の文と資料の本文が入り、資料が0件でも呼ばれる。
  - `SYSTEM_PROMPT` が「の記録では」「とあります」「可能性が高い」「おそらく」と、料金・持ち込み・時間・会場の設備・キャンセルの5語を含む。

- [ ] **Step 2: テストを走らせて失敗を確かめる**
      Run: `npx vitest run tests/unit/conversation-answer.test.ts`
      Expected: FAIL

- [ ] **Step 3: `generateAnswer` と `SYSTEM_PROMPT` を書き換える**
      プロンプトは Global Constraints の根拠の順番・言い方・答えない条件をそのまま箇条書きにし、「出どころを付けずに言い切る文を作らない」「`[app:…]` の節名を `section` に入れる」を足す。資料・案件データ・履歴は今と同じく user メッセージに入れる（`案件のデータ:\n${context}` を資料の前に置く）。

- [ ] **Step 4: テストを走らせて通ることを確かめる**
      Run: `npx vitest run tests/unit/conversation-answer.test.ts`
      Expected: PASS

- [ ] **Step 5: コミット**
      `git add src/lib/ai/conversationAnswer.ts tests/unit/conversation-answer.test.ts && git commit -m "AIの回答に出どころの種類を付ける (#893)"`

### Task 3: 毎回生成し、一般の知識の回答もプランナー確認の対象にする

**Files:**

- Modify: `src/lib/d1/ai-conversations.ts`（`AiMessage.sources` の型、`getConversation` の読み出し、`isUnanswered`、`askConversation`）
- Modify: `tests/d1/ai-answer.test.mjs`（「根拠が無ければ生成しない」系のテストを新しい挙動に直す）、`tests/d1/ai-handoff.test.mjs`
- 型が変わるので `src/app/(couple)/mypage/ai/AiChat.tsx` の出典表示を `source.title` で出すだけ直す（見た目の作り直しは #894）

**Interfaces:**

- Consumes: `loadAskContext`（Task 1）、`generateAnswer`・`AskSource`（Task 2）
- Produces: `AiMessage.sources: AskSource[] | null`。`handoff` は「答えられなかった回答」に加えて「出典に `general` を含む回答」でも `'sendable' | 'sent'`。

- [ ] **Step 1: 失敗するテストを書く**（`tests/d1/ai-answer.test.mjs`）
  - 資料が0件の式場の案件でも Workers AI が1回呼ばれ、`{kind:'app',section:'tasks'}` の回答が `status: 'answered'` で保存される。
  - `{kind:'general'}` だけの回答は `answered` で保存され、`getConversation` でその回答の `handoff` が `'sendable'` になる。
  - 1日50往復を超えると Workers AI を呼ばず `no_answer`（今のテストを残す）。
  - `ai_messages.sources_json` に古い形式 `[{"title":"駐車場のご案内","knowledgeId":"k1"}]` を直接入れた行が、`getConversation` で `{kind:'knowledge', knowledgeId:'k1', title:'駐車場のご案内'}` として読める。
  - AI が例外を出したら何も保存せず `unavailable`（今のテストを残す）。

- [ ] **Step 2: テストを走らせて失敗を確かめる**
      Run: `node --import tsx --test tests/d1/ai-answer.test.mjs tests/d1/ai-handoff.test.mjs`
      Expected: FAIL

- [ ] **Step 3: `askConversation` と読み出しを直す**
      `evidence.length` の分岐を外し、上限内なら `loadAskContext(db, user, conversation.case_id)` を渡して毎回 `generateAnswer` を呼ぶ。出典に `general` を含む回答も、直前が質問なら引き継ぎ（`handoffToChat`）できるようにする。

- [ ] **Step 4: テストを走らせて通ることを確かめる**
      Run: `node --import tsx --test tests/d1/ai-answer.test.mjs tests/d1/ai-handoff.test.mjs tests/d1/ai-conversations.test.mjs && npx vitest run tests/unit/couple-ai-chat.test.ts`
      Expected: PASS

- [ ] **Step 5: コミット**
      `git add -A src/lib/d1/ai-conversations.ts src/app/(couple)/mypage/ai/AiChat.tsx tests/d1/ai-answer.test.mjs tests/d1/ai-handoff.test.mjs && git commit -m "資料に無い質問にもアプリのデータと一般の知識で答える (#893)"`

### Task 4: 方針の文書を直し、全体を確かめる

**Files:**

- Modify: `docs/AI会話.md`（「答える範囲」「答えない条件」を設計の内容に置き換え、「情報の出どころと確かさの言い方」の表を写す）
- Modify: `docs/superpowers/specs/2026-12-18-ask-unified-design.md`（「アプリのデータから答える範囲」の表から「打ち合わせ」行を消し、新郎新婦の画面に無いため除いたと1行書く）

- [ ] **Step 1: 文書を直す**
- [ ] **Step 2: 全体の検証を走らせる**
      Run: `npm run format:check && npm run lint && npm run typecheck && npm test && npm run test:d1`
      Expected: すべて成功（lint はエラー0）
- [ ] **Step 3: デモで確かめる**
      `npm run demo -- --workers-ai` で <http://127.0.0.1:3105/login> を空欄でログインし、新郎新婦の「AIに質問」で「出席の返事は何人？」「駐車場はある？」「ご祝儀の相場は？」「ケーキの持ち込みはできる？」を聞く。順に、ゲストの出欠の記録で答える／資料で「〜とあります」／一般の知識で「おそらく」・確認できる／答えずに確認を案内、になることを確かめる（Workers AI は課金されるので4問だけ）。
- [ ] **Step 4: コミット**
      `git add docs/AI会話.md docs/superpowers/specs/2026-12-18-ask-unified-design.md && git commit -m "AI会話の方針を出どころ付きの回答に直す (#893)"`
