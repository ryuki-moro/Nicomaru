#!/usr/bin/env bash
# 自動マージの本体。.github/workflows/auto-merge.yml から呼ばれる（main のチェックアウト上で動く）。
#
#   1. マージできるPR（CLEAN・必須チェック成功の UNSTABLE）を古い順に1本マージする。
#      そのPRに「まとめて検証」で入れた他のPRのコミットも main に入るので、それらのPRと Issue も片付ける
#   2. 承認待ちのbot更新CIがあれば承認して見届ける
#   3. 必須チェックが通っていて main より遅れているだけのPRが2本以上あれば、まとめて検証する
#        - 一番古いPR（運び役）に main を取り込み、その上に残りのPRを順に merge した一時ブランチを作る
#        - 一時ブランチでCIを1回回し、通れば運び役のブランチへ早送りで push する
#        - 運び役のCIが通って運び役をマージすると、まとめたPRがすべて main に入る
#      1本だけ、またはまとめて検証が通らなかったときは、従来どおり1本だけ main を取り込む
#
# 出力: 見届けるコミットがあれば $GITHUB_OUTPUT に sha= を書く（follow-ci が承認・待機・再起動する）
set -euo pipefail

BATCH_MAX="${BATCH_MAX:-8}"
OUT="${GITHUB_OUTPUT:-/dev/null}"

# まとめて検証の merge commit の名義（Actions 上でだけ設定し、手元の設定は変えない）
if [ -n "${GITHUB_ACTIONS:-}" ]; then
  git config user.name "github-actions[bot]"
  git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
fi

# sha が main に含まれているか
in_main() {
  local status
  status=$(gh api "repos/$GH_REPO/compare/$1...main" --jq .status 2>/dev/null || echo "")
  [ "$status" = "ahead" ] || [ "$status" = "identical" ]
}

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

# ---- 対象PRの一覧（古い順） ----
prs=$(gh pr list --state open --base main --limit 200 \
  --json number,isDraft,isCrossRepository,labels,mergeStateStatus,headRefName,headRefOid \
  --jq '[.[] | select((.isDraft or .isCrossRepository) | not)
             | select([.labels[].name] | index("マージ保留") | not)]
        | sort_by(.number) | .[]
        | "\(.number) \(.mergeStateStatus) \(.headRefName) \(.headRefOid)"')

# 一覧では状態が遅延計算され UNKNOWN になりやすいため、PRごとに取り直す
resolved=""
while read -r num state branch sha; do
  [ -n "${num:-}" ] || continue
  for _ in 1 2 3 4 5; do
    [ "$state" != "UNKNOWN" ] && break
    sleep 3
    state=$(gh pr view "$num" --json mergeStateStatus --jq .mergeStateStatus)
  done
  resolved+="$num $state $branch $sha"$'\n'
done <<< "$prs"

# ---- 1周目: マージできるPRを1本マージする ----
merged=""
included=" "
while read -r num state branch sha; do
  [ -n "${num:-}" ] || continue
  case "$state" in
    CLEAN) ;;
    # 必須でないチェック（Vercel 等）が未完了・失敗の状態。必須チェックが通っていればマージする
    UNSTABLE) gh pr checks "$num" --required >/dev/null 2>&1 || continue ;;
    *) continue ;;
  esac
  if gh pr merge "$num" --merge --match-head-commit "$sha"; then
    echo "::notice::#$num をマージしました"
    merged="$num"
    close_linked_issues "$num"
    break
  fi
  echo "::warning::#$num のマージに失敗しました"
done <<< "$resolved"

# まとめて検証で運び役に入っていたPRは、先頭コミットが main に入ったので片付ける。
# GitHub は先頭コミットが main に入ったPRをマージ済みにするが、反映に少し時間がかかる
if [ -n "$merged" ]; then
  git fetch -q origin main
  while read -r num state branch sha; do
    [ -n "${num:-}" ] || continue
    [ "$num" = "$merged" ] && continue
    in_main "$sha" || continue
    # 一覧を取った後に push されたコミットがあれば、それは main に入っていないので残す
    cur_sha=$(gh pr view "$num" --json headRefOid --jq .headRefOid)
    if [ "$cur_sha" != "$sha" ] && ! in_main "$cur_sha"; then
      echo "#$num: 一覧の後に新しいコミットがあるため残します"
      continue
    fi
    included+="$num "
    pr_state=""
    for _ in $(seq 1 10); do
      pr_state=$(gh pr view "$num" --json state --jq .state)
      [ "$pr_state" != "OPEN" ] && break
      sleep 3
    done
    if [ "$pr_state" = "OPEN" ]; then
      # 待っている間に push されていたら閉じない
      cur_sha=$(gh pr view "$num" --json headRefOid --jq .headRefOid)
      if ! in_main "$cur_sha"; then
        echo "#$num: 新しいコミットがあるため残します"
        continue
      fi
      gh pr close "$num" --comment "#$merged と一緒に検証して main に入りました（自動マージ）。" || true
    fi
    echo "::notice::#$num は #$merged と一緒に main に入りました"
    close_linked_issues "$num"
  done <<< "$resolved"
fi

# ---- 2周目: 承認待ちのCIを片付け、遅れているPRに main を取り込む ----
candidates=""
while read -r num state branch sha; do
  [ -n "${num:-}" ] || continue
  [ "$num" = "$merged" ] && continue
  case "$included" in *" $num "*) continue ;; esac
  # 承認されないまま残った bot 更新後のCIがあれば、承認して見届ける（必須チェックが未報告のまま止まるため）
  if [ "$(gh api "repos/$GH_REPO/actions/runs?head_sha=$sha&event=pull_request" --jq '[.workflow_runs[] | select(.name == "CI")][0].conclusion')" = "action_required" ]; then
    echo "sha=$sha" >> "$OUT"
    echo "#$num の承認待ちCIを承認します"
    exit 0
  fi
  # マージ後は他のPRが遅れるため、CLEAN・UNSTABLE だったものも取り込み対象にする。
  # 作業中のPRまで更新しないよう、必須チェックが通っていて遅れているだけのPRに限る
  if { [ "$state" = "BEHIND" ] || { [ -n "$merged" ] && { [ "$state" = "CLEAN" ] || [ "$state" = "UNSTABLE" ]; }; }; } &&
    gh pr checks "$num" --required >/dev/null 2>&1; then
    candidates+="$num $branch $sha"$'\n'
  else
    echo "#$num: $state のため見送り"
  fi
done <<< "$resolved"

[ -n "$candidates" ] || exit 0

# PRブランチに main を取り込む（API の update-branch。非同期なので先頭コミットが変わるのを待つ）。
# 新しい先頭コミットを標準出力に出す
update_branch() {
  local num="$1" sha="$2" new_sha
  gh api -X PUT "repos/$GH_REPO/pulls/$num/update-branch" -f expected_head_sha="$sha" >/dev/null || return 1
  new_sha="$sha"
  for _ in $(seq 1 15); do
    new_sha=$(gh pr view "$num" --json headRefOid --jq .headRefOid)
    [ "$new_sha" != "$sha" ] && break
    sleep 2
  done
  [ "$new_sha" != "$sha" ] || return 1
  echo "$new_sha"
}

# まとめて検証する。成功なら運び役の新しい先頭コミットを標準出力に出す。
# 失敗しても運び役には main を取り込んだ状態が残るので、呼び出し側はそれを1本ずつの流れで見届ける
try_batch() {
  local carrier_num carrier_branch carrier_sha base members num branch sha tmp run_id conclusion list
  read -r carrier_num carrier_branch carrier_sha <<< "$(head -n1 <<< "$candidates")"

  # 運び役に main を取り込む（API で行う。workflow ファイルの変更を GITHUB_TOKEN で push できないため）
  git fetch -q origin main "+refs/heads/$carrier_branch:refs/remotes/origin/$carrier_branch"
  base="$carrier_sha"
  if ! git merge-base --is-ancestor origin/main "$carrier_sha"; then
    base=$(update_branch "$carrier_num" "$carrier_sha") || {
      echo "::warning::#$carrier_num のブランチ更新に失敗しました（衝突の可能性）" >&2
      return 2
    }
    echo "#$carrier_num に main を取り込みました" >&2
    git fetch -q origin "+refs/heads/$carrier_branch:refs/remotes/origin/$carrier_branch"
  fi
  echo "$base" > "$RUNNER_TEMP_DIR/carrier-sha"

  # 統合は別の作業ツリーで行う。このジョブの作業ツリー（main）は、後で使うローカル Action
  # （.github/actions/follow-ci）の読み込み元なので、PRのコードに切り替えない
  local wt="$RUNNER_TEMP_DIR/merge-batch"
  git worktree add -q --detach "$wt" "$base" >&2 || return 1
  cd "$wt" || return 1
  members=""
  list=""
  local count=1
  while read -r num branch sha; do
    [ -n "${num:-}" ] || continue
    [ "$num" = "$carrier_num" ] && continue
    [ "$count" -ge "$BATCH_MAX" ] && break
    # workflow ファイルを変えるPRは GITHUB_TOKEN で push できないため、1本ずつの流れに回す
    if grep -q '^\.github/workflows/' <<< "$(gh pr diff "$num" --name-only)"; then
      echo "#$num: workflow を変えるため、まとめて検証から外します" >&2
      continue
    fi
    git fetch -q origin "$sha" || continue
    if git merge -q --no-ff --no-edit -m "Merge #$num ($branch) into batch" "$sha" >&2; then
      members+="$num "
      list+="- #$num"$'\n'
      count=$((count + 1))
    else
      git merge --abort || true
      echo "#$num: 衝突するため、まとめて検証から外します" >&2
    fi
  done <<< "$candidates"
  [ -n "$members" ] || return 2
  local shown
  shown="#$(sed 's/ *$//; s/ / #/g' <<< "$members")"

  # 一時ブランチでCIを1回回す（workflow_dispatch。必須チェックには数えられないので検証専用）
  tmp="merge-batch/$GITHUB_RUN_ID"
  git push -q origin "HEAD:refs/heads/$tmp" >&2 || return 1
  gh workflow run ci.yml --ref "$tmp" >&2 || { git push -q origin --delete "$tmp" >&2 || true; return 1; }
  run_id=""
  for _ in $(seq 1 30); do
    run_id=$(gh run list --workflow ci.yml --branch "$tmp" --event workflow_dispatch --limit 1 --json databaseId --jq '.[0].databaseId // empty')
    [ -n "$run_id" ] && break
    sleep 4
  done
  conclusion=""
  if [ -n "$run_id" ]; then
    echo "#$carrier_num に ${shown}をまとめて検証します（CI $run_id）" >&2
    gh run watch "$run_id" --interval 30 >/dev/null 2>&1 || true
    conclusion=$(gh run view "$run_id" --json conclusion --jq .conclusion)
  fi
  git push -q origin --delete "$tmp" >&2 || true
  if [ "$conclusion" != "success" ]; then
    echo "::warning::まとめて検証が通りませんでした（#$carrier_num と ${shown}）。1本ずつ進めます" >&2
    return 1
  fi

  # 運び役のブランチへ早送りで push する（運び役の先頭が変わっていたら push は拒否される）
  if ! git push -q origin "HEAD:refs/heads/$carrier_branch" >&2; then
    echo "::warning::#$carrier_num へ push できませんでした。1本ずつ進めます" >&2
    return 1
  fi
  gh pr comment "$carrier_num" --body "$(printf '自動マージ: 次のPRを一緒に検証して、このPRに取り込みました。このPRのマージで一緒に main に入ります。\n\n%s' "$list")" >&2 || true
  echo "::notice::#$carrier_num に ${shown}を取り込みました" >&2
  git rev-parse HEAD
}

RUNNER_TEMP_DIR="${RUNNER_TEMP:-$(mktemp -d)}"
n_candidates=$(grep -c . <<< "$candidates")
if [ "$n_candidates" -ge 2 ]; then
  if new_sha=$(try_batch); then
    echo "sha=$new_sha" >> "$OUT"
    exit 0
  else
    rc=$?
    # 運び役に main を取り込み済みなら、そのCIを見届ける（1本ずつの流れに戻る）
    if [ "$rc" = 1 ] && [ -s "$RUNNER_TEMP_DIR/carrier-sha" ]; then
      echo "sha=$(cat "$RUNNER_TEMP_DIR/carrier-sha")" >> "$OUT"
      exit 0
    fi
  fi
fi

# ---- 1本ずつ: 古いPRから1本だけ main を取り込む ----
while read -r num branch sha; do
  [ -n "${num:-}" ] || continue
  if new_sha=$(update_branch "$num" "$sha"); then
    echo "sha=$new_sha" >> "$OUT"
    echo "#$num に main を取り込みました"
    exit 0
  fi
  echo "::warning::#$num のブランチ更新に失敗しました（衝突の可能性）"
done <<< "$candidates"
