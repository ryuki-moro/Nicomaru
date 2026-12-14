// Stop: 作業ブランチに main より進んだコミットがあるのに PR が無い（または push していない）まま
// 終わろうとしたら、1回だけ止めて /pr の手順で PR を出すよう Claude に促す。
// 作業が途中・ユーザーの確認待ちなら、Claude はそのまま終えてよい（2回目は止めない）。
// 止めたくない人は .claude/settings.local.json の env に "NICOMARU_AUTO_PR": "0" を書く。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
if (input.stop_hook_active || process.env.NICOMARU_AUTO_PR === '0') process.exit(0);

const cwd = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
const run = (cmd, args) => {
  try {
    return execFileSync(cmd, args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 15000,
    }).trim();
  } catch {
    return null;
  }
};

const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
if (!branch || ['HEAD', 'main', 'develop'].includes(branch)) process.exit(0);
if (Number(run('git', ['rev-list', '--count', 'origin/main..HEAD']) ?? 0) === 0) process.exit(0);

const prs = run('gh', [
  'pr',
  'list',
  '--head',
  branch,
  '--state',
  'open',
  '--json',
  'number',
  '--jq',
  'length',
]);
if (prs === null) process.exit(0); // gh が無い・未ログインなら何もしない

const unpushed = run('git', ['rev-list', '--count', '@{u}..HEAD']);
let reason = '';
if (prs === '0') {
  reason = `ブランチ ${branch} に main より進んだコミットがありますが、PR がありません。`;
} else if (unpushed === null || Number(unpushed) > 0) {
  reason = `ブランチ ${branch} の PR に、まだ push していないコミットがあります。`;
}
if (!reason) process.exit(0);

process.stdout.write(
  JSON.stringify({
    decision: 'block',
    reason: `${reason}依頼された作業が終わり検証も済んでいるなら、.claude/skills/pr/SKILL.md の手順で push と PR 作成まで行う。作業が途中、またはユーザーの判断待ちなら、何もせず理由を1行書いて終える。`,
  }),
);
