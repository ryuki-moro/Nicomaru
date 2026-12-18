# プランナー側のお知らせ一覧とベル Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** プランナー・式場管理者が自分宛てのお知らせに気づき（ベルの未読数）、押して該当画面を開くと既読になる。

**Architecture:** D1 に「本人宛て一覧」と「1件を開く（既読化＋行き先）」の関数を足し、`/inbox` 画面と Server Action で使う。ヘッダーのベルを staff にも出し、staff layout で未読数を数えて渡す。

**Tech Stack:** Next.js App Router（Server Components・Server Actions）、Cloudflare D1、vitest、node:test（`npm run test:d1`）

**Spec:** `docs/superpowers/specs/2026-12-18-staff-inbox-design.md`

## Global Constraints

- 対象ロールは `CASE_WORK_ROLES`（planner・admin）。system_admin にはベルも `/inbox` も出さない。
- 既存の `/notifications`（通知履歴）と新郎新婦側の画面・挙動は変えない。
- ベルの読み上げ名は「お知らせ」／「お知らせ（未読N件）」。staff は数字の札を出す（99件超は「99+」）。

## Review Focus

- 他人宛ての通知 id を送られても既読にならず、行き先も返さない → Task 1 のテスト。
- `link_path` が外部（`//evil` や `https://`）でも外へ飛ばさない → Task 1 のテスト。
- 席次・演出の提出で担当プランナーの未読が 1 増える → Task 1 のテスト。
- system_admin のヘッダーにベルが出ない → Task 2 のテスト。

---

### Task 1: D1 関数（本人宛て一覧・1件を開く）

**Files:**

- Modify: `src/lib/d1/notifications.ts`
- Test: `tests/d1/staff-inbox.test.mjs`

**Interfaces:**

- Produces: `listOwnNotifications(db, user, offset): Promise<OwnNotification[]>`（`LIST_PAGE_SIZE + 1` 件まで、本人宛てだけ、新しい順）。
  `openOwnNotification(db, user, id): Promise<string | null>`（本人宛てなら既読にして行き先を返す。行き先は `link_path` が内部パスならそれ、違えば `/cases/{case_id}`。本人宛てでなければ null）。

- [ ] テスト: 席次提出・演出提出で `countUnreadNotifications(planner)` が 0→1→2、`listOwnNotifications` に他人宛てが混ざらない、`openOwnNotification` で未読が減り行き先が `/cases/{id}`、他人の id は null で既読にならない、`//x` の link_path は `/cases/{id}` になる。
- [ ] 失敗を確かめ、実装し、`npm run test:d1` で通す。コミット。

### Task 2: ヘッダーのベル・staff layout・`/inbox` 画面

**Files:**

- Modify: `src/components/layout/AppHeader.tsx`, `src/app/(staff)/layout.tsx`, `src/middleware.ts`, `src/lib/observability/performance.ts`
- Create: `src/app/(staff)/inbox/page.tsx`, `src/app/(staff)/inbox/actions.ts`
- Test: `tests/unit/staff-inbox.test.ts`

- [ ] テスト: planner の AppHeader に `href="/inbox"` と未読数・「お知らせ（未読3件）」、system_admin には無し、couple は今のまま。`/inbox` 画面は本人宛てを描き、未読の目印と、各項目が id を持つフォームになっている。
- [ ] 実装、`npm test` で通す。コミット。
- [ ] `npm run demo` で planner として開き、提出→ベル→押す→既読をスクリーンショットで確かめる。
