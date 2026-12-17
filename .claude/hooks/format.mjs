// PostToolUse（Edit / Write / MultiEdit）: Claude が書いたファイルを Prettier で整形する。
// CI の `npm run format:check` で落ちないようにするため。.prettierignore の対象と未対応の拡張子は触らない。
// 整形に失敗しても作業は止めない（CI と /pr の format:check で拾う）。
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
const file = input.tool_input?.file_path;
const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
const prettier = path.join(root, 'node_modules', 'prettier', 'bin', 'prettier.cjs');

if (file && existsSync(file) && existsSync(prettier)) {
  try {
    execFileSync(
      process.execPath,
      [prettier, '--write', '--ignore-unknown', '--log-level', 'warn', file],
      {
        cwd: root,
        stdio: ['ignore', 'ignore', 'pipe'],
        timeout: 20000,
      },
    );
  } catch (e) {
    process.stderr.write(`prettier で整形できませんでした: ${file}\n${e.stderr ?? e.message}\n`);
  }
}
