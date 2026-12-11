#!/usr/bin/env bash
# 自動マージの本体。.github/workflows/auto-merge.yml から呼ばれる（main のチェックアウト上で動く）。
#
#   1. 承認待ち（action_required）の bot 更新後CIを承認する。1本目は follow-ci で見届ける
#   2. 必須チェック（verify・e2e・security）が通ったPRを、古い順にすべてマージする
#      - main の ruleset は strict（最新の main の取り込み）を求めないため、main の取り込みはしない
#      - main のCI（push）が落ちている間は、修正PR（ブランチが ci-autofix/ で始まる）だけをマージする
#   3. main と衝突したPR（DIRTY）は、conflict-fix.yml を起動して Claude に解かせる
#   4. main のCIを見張る。bot（GITHUB_TOKEN）のマージは push のCIを起こさないため、マージしたら
#      main のCIを workflow_dispatch で起動する。落ちていれば ci-autofix.yml を起動して修正PRを作らせる
#
# 出力: 見届けるコミットがあれば $GITHUB_OUTPUT に sha= を書く（follow-ci が承認・待機・再起動する）
set -euo pipefail

OUT="${GITHUB_OUTPUT:-/dev/null}"

# PR が `Closes #番号` でリンクしている Issue を閉じる（GITHUB_TOKEN のマージでは自動で閉じないため）
close_linked_issues() {
  local num="$1" issues issue
  issues=$(gh pr view "$num" --json closingIssuesReferences \
    --jq ".closingIssuesReferences[] | select(.url | startswith(\"https://github.com/$GH_REPO/issues/\")) | .number" \
    || echo "")
  for issue in $issues; do
    if [ "$(gh issue view "$issue" --json state --jq .state || true)" = "OPEN" ]; then
      gh issue close "$issue" --reason completed \
        --comment "#$num のマージで閉じます（自動マージ）。" \
        && echo "::notice::#$issue を閉じました" \
        || echo "::warning::#$issue を閉じられませんでした"
    fi
  done
}

# main のCI（push か workflow_dispatch）の状態を読む
#   main_busy: 実行中・待機中がある / last_*: 最後に完了した実行
read_main_ci() {
  local filter='[.[] | select(.event == "push" or .event == "workflow_dispatch")]'
  local fields=(--workflow ci.yml --branch main --limit 20 --json "databaseId,event,status,conclusion,headSha")
  main_busy=$(gh run list "${fields[@]}" --jq "$filter | any(.[]; .status != \"completed\")" 2>/dev/null || echo false)
  read -r last_id last_conclusion last_sha <<< "$(gh run list "${fields[@]}" \
    --jq "$filter | [.[] | select(.status == \"completed\")][0] // {} | \"\(.databaseId) \(.conclusion) \(.headSha)\"" 2>/dev/null || echo "")"
  main_head=$(gh api "repos/$GH_REPO/commits/main" --jq .sha)
}

dispatched=false
dispatch_main_ci() {
  [ "$dispatched" = false ] || return 0
  dispatched=true
  if gh workflow run ci.yml --ref main >/dev/null 2>&1; then
    echo "main のCIを起動しました"
  else
    echo "::warning::main のCIを起動できませんでした"
  fi
}

# ---- 対象PRの一覧（古い順） ----
prs=$(gh pr list --state open --base main --limit 200 \
  --json number,isDraft,isCrossRepository,labels,mergeStateStatus,headRefName,headRefOid \
  --jq '[.[] | select((.isDraft or .isCrossRepository) | not)
             | select([.labels[].name] | index("マージ保留") | not)]
        | sort_by(.number) | .[]
        | "\(.number) \(.mergeStateStatus) \(.headRefName) \(.headRefOid) \([.labels[].name] | index("自動修正しない") != null)"')

read_main_ci
red=false
if [ "$last_conclusion" = "failure" ]; then
  red=true
  echo "::warning::main のCIが落ちているため、修正PR（ci-autofix/）だけをマージします"
  if [ "$last_sha" != "$main_head" ]; then
    # 落ちた実行より main が進んでいる。最新の main で確かめ直す（ci-autofix は最新でない実行を直さない）
    [ "$main_busy" = true ] || dispatch_main_ci
  elif [ -z "$(gh pr list --state open --limit 200 --json headRefName --jq '[.[] | select(.headRefName | startswith("ci-autofix/main-"))][0].headRefName // empty')" ] &&
    [ "$(gh run list --workflow ci-autofix.yml --limit 10 --json status --jq 'any(.[]; .status != "completed")')" != true ]; then
    # 修正PRも修正中の実行も無ければ、Claude に修正PRを作らせる
    gh workflow run ci-autofix.yml -f run_id="$last_id" >/dev/null 2>&1       && echo "main のCI失敗（$last_id）の自動修正を起動しました"       || echo "::warning::ci-autofix を起動できませんでした"
  fi
fi
merged_any=false

followed=""
while read -r num state branch sha no_autofix; do
  [ -n "${num:-}" ] || continue

  # 一覧では状態が遅延計算され UNKNOWN になりやすいため、取り直す
  for _ in 1 2 3 4 5; do
    [ "$state" != "UNKNOWN" ] && break
    sleep 3
    state=$(gh pr view "$num" --json mergeStateStatus --jq .mergeStateStatus)
  done

  # 承認されないまま残った bot 更新後のCIは承認する（必須チェックが未報告のまま止まるため）
  run=$(gh api "repos/$GH_REPO/actions/runs?head_sha=$sha&event=pull_request" \
    --jq '[.workflow_runs[] | select(.name == "CI")][0] | "\(.id) \(.conclusion)"' 2>/dev/null || echo "")
  if [ "${run#* }" = "action_required" ]; then
    if [ -z "$followed" ]; then
      # 1本目は follow-ci が承認して見届け、終わったらこのワークフローを起動し直す
      followed="$sha"
      echo "sha=$sha" >> "$OUT"
      echo "#$num の承認待ちCIを見届けます"
    elif gh api -X POST "repos/$GH_REPO/actions/runs/${run%% *}/approve" >/dev/null 2>&1; then
      echo "#$num の承認待ちCIを承認しました"
    fi
    continue
  fi

  case "$state" in
    CLEAN) ;;
    # 必須でないチェック（Vercel 等）が未完了・失敗の状態。必須チェックが通っていればマージする
    UNSTABLE) gh pr checks "$num" --required >/dev/null 2>&1 || { echo "#$num: 必須チェック未完了"; continue; } ;;
    DIRTY)
      if [ "$no_autofix" = true ]; then
        echo "#$num: main と衝突（自動修正しないラベル付きのため人の対応待ち）"
        continue
      fi
      echo "#$num: main と衝突しているため、conflict-fix を起動します"
      gh workflow run conflict-fix.yml -f pr="$num" >/dev/null 2>&1 \
        || echo "::warning::#$num の conflict-fix を起動できませんでした"
      continue
      ;;
    *)
      echo "#$num: $state のため見送り"
      continue
      ;;
  esac

  if [ "$red" = true ] && [[ "$branch" != ci-autofix/* ]]; then
    echo "#$num: main のCIが落ちているため見送り"
    continue
  fi

  if gh pr merge "$num" --merge --match-head-commit "$sha"; then
    echo "::notice::#$num をマージしました"
    merged_any=true
    close_linked_issues "$num"
    # マージ済みブランチを消す（#631）。main と、ほかの開いたPRの土台になっている
    # ブランチは消さない。フォークからのPRは一覧の時点で対象外。
    if [ "$branch" != "main" ] &&
      [ -z "$(gh pr list --state open --base "$branch" --limit 1 --json number --jq '.[0].number // empty' 2>/dev/null)" ]; then
      gh api -X DELETE "repos/$GH_REPO/git/refs/heads/$branch" >/dev/null 2>&1 \
        && echo "::notice::ブランチ $branch を削除しました" \
        || echo "::warning::ブランチ $branch を削除できませんでした"
    fi
  else
    echo "::warning::#$num のマージに失敗しました"
  fi
done <<< "$prs"

# マージした、または最後のCIより main が進んでいれば、main のCIを回す
# （実行中なら回さない。終わった後の見回りで最新の main を確かめ直す）
if [ "$main_busy" != true ] && { [ "$merged_any" = true ] || [ "$last_sha" != "$main_head" ]; }; then
  dispatch_main_ci
fi
