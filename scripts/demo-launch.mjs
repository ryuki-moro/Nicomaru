// AIデモを始める.bat / AIデモを終わる.bat の中身（bat に日本語を書くと cmd が文字コードを取り違えるため、こちらに置く）。
//   node scripts/demo-launch.mjs start  … npm run demo:all を最小化したウィンドウで起動し、準備ができたら発表者の画面を開く
//   node scripts/demo-launch.mjs stop   … 起動したアプリをまとめて止める
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';

const PID_FILE = '.wrangler/demo-all.pid';
const WRANGLER = resolve(import.meta.dirname, '../node_modules/wrangler/bin/wrangler.js');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** wrangler login 済みか（scripts/d1-local.mjs と同じ判定） */
function loggedIn() {
  const { stdout = '' } = spawnSync(process.execPath, [WRANGLER, 'whoami'], {
    encoding: 'utf8',
    timeout: 30_000,
  });
  return /You are logged in/i.test(stdout);
}

/** 目印のプロセスがまだ動いているAIデモか（落ちたあとに目印だけ残り、番号が別のプロセスに使い回されることがある） */
async function runningPid() {
  const pid = Number(await readFile(PID_FILE, 'utf8').catch(() => ''));
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const { stdout = '' } = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
    ],
    { encoding: 'utf8' },
  );
  if (stdout.includes('demo-all.mjs')) return pid;
  await rm(PID_FILE, { force: true });
  return null;
}

async function start() {
  if (!existsSync('node_modules')) {
    console.log('初回の準備をしています（npm ci、数分かかります）…');
    if (spawnSync('npm', ['ci'], { stdio: 'inherit', shell: true }).status !== 0) {
      console.error('npm ci に失敗しました。');
      return 1;
    }
  }
  if (await runningPid()) {
    console.error('前のAIデモが動いています。先に AIデモを終わる.bat を実行してください。');
    return 1;
  }
  // AI補助は Cloudflare Workers AI で動く。未ログインなら、その場でログインするか、AIなしで進めるかを選ぶ
  if (!loggedIn()) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    console.log('AI補助（Cloudflare Workers AI）を使うには Cloudflare へのログインが必要です。');
    const answer = (await rl.question('いまログインしますか？ [Y/n]: ')).trim().toLowerCase();
    rl.close();
    if (answer !== 'n') {
      spawnSync(process.execPath, [WRANGLER, 'login'], { stdio: 'inherit' });
      if (!loggedIn()) console.log('ログインできませんでした。AI補助なしで起動します。');
    } else console.log('AI補助なしで起動します（AI欄は「利用できません」と表示されます）。');
  }
  spawn(
    'cmd',
    [
      '/c',
      'start',
      'にこまる AIデモ（閉じると終了）',
      '/min',
      'cmd',
      '/c',
      'npm run demo:all -- --open || pause',
    ],
    { stdio: 'ignore', detached: true },
  ).unref();
  console.log('起動しています。約30秒で発表者の画面が開きます。');
  console.log(
    '開かないときは、タスクバーの「にこまる AIデモ」のウィンドウでエラーを確認してください。',
  );
  await pause(5000);
  return 0;
}

async function stop() {
  const pid = await runningPid();
  if (!pid) console.log('動いているAIデモはありません。');
  else {
    execFileSync('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore' });
    await rm(PID_FILE, { force: true });
    console.log('AIデモを終了しました。');
  }
  await pause(3000);
  return 0;
}

const command = process.argv[2];
process.exitCode = command === 'start' ? await start() : command === 'stop' ? await stop() : 1;
