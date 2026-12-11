// PreToolUse フック: Claude Code が実行・編集しようとしたものを検査し、禁止事項なら止める。
// exit 2 で止めると、stderr の文面が Claude に返り、別の手段を選び直させる。
// うっかりを防ぐためのもので、迂回を完全に防ぐものではない（.githooks/pre-push と同じ位置づけ）。
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const input = JSON.parse(readFileSync(0, 'utf8'));
const tool = input.tool_name;
const args = input.tool_input ?? {};

function stop(message) {
  console.error(`[guard] ${message}`);
  process.exit(2);
}

if (tool === 'Bash' || tool === 'PowerShell') {
  const command = args.command ?? '';
  const rules = [
    [/--no-verify/, '--no-verify で Git のフックを飛ばさない'],
    [/git\s+push\b.*(--force|\s-f\b)/, 'force push は人が行う'],
    [/git\s+push\b.*[\s:]main(\s|$)/, 'main へは push しない（PR 経由）'],
    [/git\s+reset\s+--hard/, 'reset --hard は人が行う'],
    [
      /wrangler\b.*(--remote|\bdeploy\b|\bsecret\b)|cf:deploy|db:d1:(migrate:remote|bootstrap-admin)/,
      '本番の配備・本番 D1・秘密値の操作は人が行う',
    ],
    [
      /\brm\s+-\w*r|\b(Remove-Item|rm|del|ri|rd|rmdir)\b.*-Recurse|\brmdir\s+\/s/i,
      '再帰削除は人が行う',
    ],
  ];
  for (const [pattern, message] of rules) {
    if (pattern.test(command)) stop(message);
  }
  if (/git\s+commit\b/.test(command)) {
    const cwd = input.cwd && existsSync(input.cwd) ? input.cwd : undefined;
    let branch = '';
    try {
      branch = execFileSync('git', ['branch', '--show-current'], { cwd, encoding: 'utf8' }).trim();
    } catch {
      // git が使えない場所では判定しない（main への push は pre-push が止める）
    }
    if (branch === 'main') stop('main ではコミットしない。先にブランチを作る');
  }
}

if (tool === 'Edit' || tool === 'Write' || tool === 'MultiEdit') {
  const file = args.file_path ?? '';
  if (/[\\/]cloudflare[\\/]migrations[\\/]\d{4}_[^\\/]+\.sql$/.test(file) && existsSync(file)) {
    stop('適用済みのマイグレーションは書き換えず、新しい番号のファイルで足す');
  }
}
