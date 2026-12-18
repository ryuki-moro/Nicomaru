# AI会話のスタッフ向け表示 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 担当プランナーと自式場の管理者が、案件の画面からその案件の AI 会話を読めるようにする。

**Architecture:** 権限は既存の `scope`（`listConversations` / `getConversation`）に任せる。`/cases/[caseId]/ai` の Server Component で会話を全部読み、読み取り専用で描く。案件詳細の操作から開く。

**Tech Stack:** Next.js App Router、Cloudflare D1、node:test（`npm run test:d1`）

**Spec:** `docs/superpowers/specs/2026-12-18-ai-conversation-staff-view-design.md`

## Global Constraints

- 案内文: 「式場の資料から答えます。担当プランナーと式場の管理者はこの会話を見られます。」
- 操作のリンク名: 「AIの会話」。ページの見出し: 「AIの会話」
- 会話が無いとき: 「まだAIへの質問はありません。」

## Review Focus

- 同じ式場の担当外プランナー（`plannerA2`）が caseA の会話を一覧・取得 → 404（Task 1 のテスト）
- 管理者（`adminA`）は caseA の会話を読める（Task 1）
- 他式場の管理者（`adminB`）→ 404（Task 1）
- アーカイブ済み案件: 管理者は読める・プランナーは scope で 404 → 画面はエラーページへ（Task 2、`caseRow` の NOT_FOUND を redirect）
- URL の caseId と会話の案件が違う: 会話は `listConversations(caseId)` から引くので混ざらない（Task 2）

---

### Task 1: 権限テスト

**Files:** Test: `tests/d1/ai-conversations.test.mjs`

- [ ] テスト「担当外のプランナー・他式場の管理者は会話を一覧・取得できない」: `plannerA2`・`adminB` で `listConversations(caseA)` と `getConversation(id)` が `isNotFound`
- [ ] テスト「自式場の管理者は会話を読める」: `adminA` で `getConversation` の messages.length === 2
- [ ] `npm run test:d1 -- tests/d1/ai-conversations.test.mjs` が通る（既存の scope で満たすので、先に scope を壊して落ちることを確かめる）
- [ ] コミット

### Task 2: スタッフ画面と導線・案内文

**Files:**

- Create: `src/app/(staff)/cases/[caseId]/ai/page.tsx`
- Modify: `src/app/(staff)/cases/[caseId]/CaseOverview.tsx`（`CaseActions` に「AIの会話」）
- Modify: `src/app/(couple)/mypage/ai/page.tsx:23`（案内文）
- Modify: `docs/AI会話.md`（見られる範囲）

- [ ] ページ: `requirePageUser('planner','admin')`、`caseRow` で NOT_FOUND → `/error?code=404`、パンくず・見出し・案件番号/カップル名/挙式日はチャット画面と同じ。会話ごとに作成日時と発言（新郎新婦/AI、根拠、送信済み）を出す
- [ ] `npm run demo` で planner として開き、会話あり・なしを確かめる
- [ ] format/lint/typecheck/test が通る。コミット
