import { execFileSync, spawn } from 'node:child_process';
import { encryptPii } from '../src/lib/crypto.ts';
import { randomBytes, hkdfSync } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { seedAppFixtures } from './d1-fixtures.mjs';
import { seedDemoFixtures, demoResetMessage } from './d1-demo-fixtures.mjs';
import { renameAppliedMigrations } from './d1-renamed-migrations.mjs';

// --demo: ログイン不要デモ（架空の5案件・ログイン素通り）。--reset でデモのデータを作り直す。
const demo = process.argv.includes('--demo');
const dir = demo ? '.wrangler/demo' : '.wrangler/app-local';
// dev:d1 と同時に起動できるよう、デモは別のポートで待ち受ける（src/lib/d1/mode.ts の isLocalD1Origin）。
// --port: 複数の作業フォルダで同時に起動するときに番号を変える。範囲は mode.ts が許可するものに合わせる。
const defaultPort = demo ? 3105 : 3104;
const port = Number(
  parseArgs({ options: { port: { type: 'string' } }, strict: false }).values.port ?? defaultPort,
);
if (!Number.isInteger(port) || port < defaultPort || port > 3199) {
  console.error(`--port は ${defaultPort}〜3199 の番号で指定してください（例: --port 3115）`);
  process.exit(1);
}
// --lan: スマホから開けるよう、デモだけをLANのプライベートIPで待ち受ける（--lan=192.168.x.x で指定も可）。
// ログイン不要のデモなので、同じネットワークの誰でも開ける。発表・確認の間だけ使う。
const lanArg = process.argv.find((a) => a === '--lan' || a.startsWith('--lan='));
if (lanArg && !demo) {
  console.error('--lan は npm run demo -- --lan でだけ使えます');
  process.exit(1);
}
const lanHost = lanArg ? (lanArg.split('=')[1] ?? findLanAddress()) : null;
if (lanArg && !lanHost) {
  console.error(
    'LANのIPアドレスが見つかりません。npm run demo -- --lan=192.168.x.x のように指定してください',
  );
  process.exit(1);
}
const host = lanHost ?? '127.0.0.1';
const origin = `http://${host}:${port}`;
if (lanHost) process.env.NICOMARU_DEMO_LAN_ORIGIN = origin;
function findLanAddress() {
  const virtual = /vEthernet|WSL|Hyper-V|VirtualBox|VMware|Loopback|docker/i;
  const candidates = Object.entries(networkInterfaces())
    .filter(([name]) => !virtual.test(name))
    .flatMap(([, list]) => list ?? [])
    .filter((a) => a.family === 'IPv4' && !a.internal)
    .map((a) => a.address)
    .filter((ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip));
  return candidates[0] ?? null;
}
process.env.WRANGLER_SEND_METRICS = 'false';
// 複数のworktreeで同時起動しても、service binding(nicomaru-chat)が他の起動のWorkerへ向かないよう、registryを起動ごとに分ける
process.env.WRANGLER_REGISTRY_PATH = resolve(dir, 'registry');
const secretFile = `${dir}/auth-secret`;
if (demo && process.argv.includes('--reset')) {
  // 秘密値は残す。暗号化鍵やチャットの署名が変わらず、開いたままの画面をつなぎ直さずに済む
  const kept = await readFile(secretFile, 'utf8').catch(() => null);
  await rm(dir, { recursive: true, force: true, maxRetries: 10 });
  await mkdir(dir, { recursive: true });
  if (kept) await writeFile(secretFile, kept);
}
await mkdir(dir, { recursive: true });
let secret;
try {
  secret = await readFile(secretFile, 'utf8');
} catch {
  secret = randomBytes(32).toString('hex');
  await writeFile(secretFile, secret, { flag: 'wx' });
}
process.env.PII_ENCRYPTION_KEY = Buffer.from(
  hkdfSync('sha256', Buffer.from(secret, 'hex'), '', 'nicomaru-local-pii', 32),
).toString('base64');
const demoPassword = Buffer.from(
  hkdfSync('sha256', Buffer.from(secret, 'hex'), '', 'nicomaru-demo-login', 24),
).toString('base64url');
process.env.PII_HMAC_KEY = Buffer.from(
  hkdfSync('sha256', Buffer.from(secret, 'hex'), '', 'nicomaru-local-hmac', 32),
).toString('base64');
// チャットWorker(別プロセス)と本体で共有するチケット署名の秘密値
const chatSecret = Buffer.from(
  hkdfSync('sha256', Buffer.from(secret, 'hex'), '', 'nicomaru-local-chat-ticket', 32),
).toString('base64url');
// アプリの番号に合わせてずらす（3104 → 8794・9394、3105 → 8795・9395）
const chatPort = String(port + 5690);
const inspectorPort = String(port + 6290);
const setupOnly = process.argv.includes('--setup-only');
// AI補助は本番と同じく、アプリ内で Cloudflare Workers AI に処理させる。
// Workers AI にはローカルの代替が無いため、wrangler login 済みのアカウントへ実際に問い合わせ、課金される。
//   デモ（--demo）: ログイン済みなら既定で使う。--no-ai で使わずに起動する（AI欄は「利用できません」になる）。
//   開発（dev:d1）: テストや普段の開発で課金しないよう、--workers-ai を付けたときだけ使う。
const workersAi =
  !setupOnly &&
  !process.argv.includes('--no-ai') &&
  (process.argv.includes('--workers-ai') || demo) &&
  wranglerLoggedIn();

/** wrangler login 済み（または CLOUDFLARE_API_TOKEN あり）か。確かめられなければ未ログインとして扱う */
function wranglerLoggedIn() {
  try {
    const out = execFileSync(
      process.execPath,
      [resolve(import.meta.dirname, '../node_modules/wrangler/bin/wrangler.js'), 'whoami'],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 30_000,
      },
    );
    return /You are logged in/i.test(out);
  } catch {
    return false;
  }
}
// Windows では child.kill() が孫プロセス(workerd)を残すため、プロセスツリーごと止める
const killTree = (c) => {
  if (!c || c.exitCode !== null) return;
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {}
  } else c.kill('SIGTERM');
};
// 本体の service binding(CHAT)が解決できるよう、getPlatformProxy より先に起動する
const chat = setupOnly
  ? null
  : spawn(
      process.execPath,
      [
        'node_modules/wrangler/bin/wrangler.js',
        'dev',
        '-c',
        'cloudflare/chat/wrangler.jsonc',
        '--port',
        chatPort,
        '--ip',
        host,
        '--inspector-port',
        inspectorPort,
        '--persist-to',
        `${dir}/chat`,
        '--var',
        `APP_BASE_URL:${origin}`,
        '--var',
        `CHAT_TICKET_SECRET:${chatSecret}`,
        '--show-interactive-dev-session=false',
      ],
      { stdio: 'inherit', env: { ...process.env, CI: 'true' } },
    );
process.on('exit', () => killTree(chat));
// 番号を付け替える前の名前で適用済みの手元DBを、今の名前に揃えてから流す（Issue #266）
{
  const before = await getPlatformProxy({
    configPath: 'cloudflare/wrangler.jsonc',
    persist: { path: `${dir}/v3` },
  });
  try {
    for (const { from, to } of await renameAppliedMigrations(before.env.DB)) {
      console.log(`適用済みのマイグレーション名を付け替えました: ${from} → ${to}`);
    }
  } finally {
    await before.dispose();
  }
}
execFileSync(
  process.execPath,
  [
    'node_modules/wrangler/bin/wrangler.js',
    'd1',
    'migrations',
    'apply',
    'DB',
    '--local',
    '--config',
    'cloudflare/wrangler.jsonc',
    '--persist-to',
    dir,
  ],
  { stdio: 'inherit', env: { ...process.env, CI: 'true' } },
);
const platform = await getPlatformProxy({
  configPath: 'cloudflare/wrangler.jsonc',
  persist: { path: `${dir}/v3` },
});
try {
  const existing = await platform.env.DB.prepare('SELECT count(*) AS n FROM venues').first();
  if (!existing.n) {
    const fixture = demo
      ? await seedDemoFixtures(platform.env.DB, encryptPii, demoPassword, platform.env.FILES)
      : await seedAppFixtures(platform.env.DB, encryptPii);
    await writeFile(`${dir}/credentials.json`, JSON.stringify(fixture, null, 2), { flag: 'wx' });
  }
} finally {
  await platform.dispose();
}
const demoLogin = demo ? JSON.parse(await readFile(`${dir}/credentials.json`, 'utf8')) : null;
const resetMessage = demoLogin && demoResetMessage(demoLogin);
if (resetMessage) {
  console.error(resetMessage);
  process.exit(1);
}
if (workersAi)
  console.log(
    'AI補助は Cloudflare Workers AI で処理します（wrangler login 済みのアカウントに課金されます）。',
  );
else if (
  !setupOnly &&
  !process.argv.includes('--no-ai') &&
  (demo || process.argv.includes('--workers-ai'))
)
  console.warn(
    'Cloudflare にログインしていないため、AI補助なしで起動します。使うときは npx wrangler login のあと起動し直してください。',
  );
if (!demo) console.log('D1ローカル準備完了。検証アカウント: .wrangler/app-local/credentials.json');
if (setupOnly) process.exit(0);
const child = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'dev', '--hostname', host, '--port', String(port)],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      NICOMARU_DB: 'd1-local',
      NEXT_PUBLIC_NICOMARU_DB: 'd1-local',
      APP_BASE_URL: origin,
      CHAT_WS_URL: `ws://${host}:${chatPort}/ws`,
      CHAT_TICKET_SECRET: chatSecret,
      NICOMARU_D1_DIR: dir,
      ...(workersAi && {
        NICOMARU_WORKERS_AI: 'on',
        NICOMARU_WRANGLER_CONFIG: 'cloudflare/wrangler.workers-ai.jsonc',
      }),
      BETTER_AUTH_SECRET: secret,
      ...(demoLogin && {
        NICOMARU_DEMO_LOGIN: 'true',
        NEXT_PUBLIC_NICOMARU_DEMO_LOGIN: 'true',
        DEMO_PLANNER_EMAIL: demoLogin.planner,
        DEMO_COUPLE_EMAIL: demoLogin.couple,
        DEMO_ADMIN_EMAIL: demoLogin.admin,
        DEMO_SYSTEM_ADMIN_EMAIL: demoLogin.systemAdmin,
        DEMO_LOGIN_PASSWORD: demoPassword,
        // 打ち合わせ記録を ?memo=demo で開くと、メモ欄にこの文面が入った状態になる
        DEMO_MEETING_MEMO: await readFile('docs/発表/AIデモ/打ち合わせメモ.txt', 'utf8').catch(
          () => '',
        ),
      }),
    },
  },
);
child.on('exit', (code) => process.exit(code ?? 1));
process.on('SIGINT', () => child.kill('SIGINT'));
process.on('SIGTERM', () => child.kill('SIGTERM'));
if (demo) await warmDemo();
if (lanHost)
  console.log(
    `\nスマホと同じWi-Fiにつなぎ、${origin}/login を開いてください（PCでもこのURLで開きます。127.0.0.1 では開けません）。\n` +
      'つながらないときは、Windowsのファイアウォールで Node.js のプライベートネットワークへの受信を許可してください。\n',
  );

// next dev は画面を初めて開いたときにコンパイルする（1画面20秒前後）。
// 発表中に待たないよう、ログインと主な画面を先に一度開いておく。
async function warmDemo() {
  const get = (path, cookie) =>
    fetch(origin + path, { headers: cookie ? { cookie } : {}, redirect: 'manual' }).then((r) =>
      r.text(),
    );
  for (;;) {
    try {
      await get('/login');
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  const pages = {
    couple: [
      '/mypage',
      '/mypage/tasks',
      '/mypage/guests',
      '/mypage/seating',
      '/mypage/timeline',
      '/mypage/case',
      '/mypage/notifications',
    ],
    planner: [
      '/cases',
      '/chats',
      '/dashboard',
      '/notifications',
      '/submissions',
      '/templates',
      '/plan-types',
    ],
  };
  for (const [role, paths] of Object.entries(pages)) {
    try {
      const response = await fetch(`${origin}/api/auth/demo-login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({ role }),
      });
      const cookie = response.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ');
      for (const path of paths) {
        const html = await get(path, cookie);
        const caseId = path === '/cases' && html.match(/\/cases\/([\w-]{8,})/)?.[1];
        if (caseId)
          for (const sub of ['', '/sheet', '/follow', '/meeting-notes'])
            await get(`/cases/${caseId}${sub}`, cookie);
      }
    } catch (cause) {
      console.warn(`画面の事前準備に失敗しました（${role}）: ${cause}`);
    }
  }
  console.log(`デモの準備完了。${origin}/login を開き、そのままログインしてください。`);
}
