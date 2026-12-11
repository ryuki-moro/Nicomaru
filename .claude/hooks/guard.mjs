// PreToolUse（Bash / PowerShell）: 取り返しのつかない git・gh 操作を Claude に実行させない。
// 止めたときは exit 2 と理由を返し、Claude には「ユーザーに頼む」よう伝える。
// .githooks/pre-push（main への push を止める）と同じく、うっかりを防ぐためのもの。
import { readFileSync } from 'node:fs';

const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
const command = String(input.tool_input?.command ?? '');

// コマンドを ; && || | 改行 で区切り、1つずつ調べる
const rules = [
  [
    /^git\s+push\b.*(\s--force(-with-lease)?\b|\s-[a-zA-Z]*f\b|\s\+\S)/,
    '強制 push はしない（他の人の作業を消すおそれがある）',
  ],
  [
    /^git\s+push\b.*(\s|:)(refs\/heads\/)?main$|^git\s+push\b.*(\s|:)(refs\/heads\/)?main\s/,
    'main へ直接 push しない（PR から入れる）',
  ],
  [/^git\s+(push|commit)\b.*\s--no-verify\b/, '--no-verify で git hook を迂回しない'],
  [/^git\s+reset\s+.*--hard\b/, 'git reset --hard は未コミットの変更を消す'],
  [/^git\s+clean\s+.*-[a-zA-Z]*f/, 'git clean -f は追跡外のファイルを消す'],
  [/^git\s+branch\s+.*-D\b/, 'git branch -D は未マージのブランチを消す'],
  [/^gh\s+pr\s+merge\b/, 'PR は CI が通ると自動マージされる。手でマージしない'],
  [/^gh\s+(repo\s+(delete|edit)|secret|variable)\b/, 'リポジトリ設定・secret は変更しない'],
];

for (const part of command.split(/\r?\n|;|&&|\|\||\|/)) {
  const cmd = part.trim().replace(/\s+/g, ' ');
  for (const [pattern, reason] of rules) {
    if (pattern.test(cmd)) {
      process.stderr.write(
        `止めました: ${reason}\n対象: ${cmd}\n必要ならユーザーに理由を伝え、本人に実行してもらう。\n`,
      );
      process.exit(2);
    }
  }
}
