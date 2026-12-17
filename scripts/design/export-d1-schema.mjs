// cloudflare/migrations/*.sql を空のローカルD1へ順に適用し、sqlite_master と PRAGMA から
// 表・列・PK・FK・索引・CHECK を読み取って docs/詳細設計/schema.json へ書き出す。
// 実データ・秘密値・外部通信なし。再生成: node scripts/design/export-d1-schema.mjs
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { format, resolveConfig } from 'prettier';
import { getPlatformProxy } from 'wrangler';

const dir = 'cloudflare/migrations';
const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
const statements = (sql) =>
  sql
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
const checksOf = (sql) => {
  const checks = [];
  for (const match of sql.matchAll(/\bCHECK\s*\(/gi)) {
    let depth = 0;
    let end = match.index + match[0].length - 1;
    for (; end < sql.length; end++) {
      if (sql[end] === '(') depth++;
      if (sql[end] === ')' && --depth === 0) break;
    }
    checks.push(sql.slice(match.index, end + 1).replace(/\s+/g, ' '));
  }
  return checks;
};

const platform = await getPlatformProxy({
  configPath: 'cloudflare/wrangler.jsonc',
  persist: false,
});
const db = platform.env.DB;
try {
  for (const f of files)
    await db.batch(statements(await readFile(`${dir}/${f}`, 'utf8')).map((s) => db.prepare(s)));
  const all = async (sql) => (await db.prepare(sql).all()).results;
  const rows = await all(
    "SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations' ORDER BY name",
  );
  const tables = [];
  for (const { name, sql } of rows) {
    const pragma = (kind, arg = name) => all(`PRAGMA ${kind}("${arg}")`);
    const columns = (await pragma('table_info')).map((c) => ({
      name: c.name,
      type: c.type,
      notnull: Boolean(c.notnull),
      default: c.dflt_value,
      pk: c.pk,
    }));
    const fkRows = await pragma('foreign_key_list');
    const foreignKeys = [...new Set(fkRows.map((k) => k.id))].map((id) => {
      const parts = fkRows.filter((k) => k.id === id).sort((a, b) => a.seq - b.seq);
      return {
        from: parts.map((k) => k.from),
        table: parts[0].table,
        // to が NULL のときは参照先の主キー（SQLite の仕様）
        to: parts.map((k) => k.to),
        on_delete: parts[0].on_delete,
      };
    });
    const indexes = [];
    for (const index of await pragma('index_list'))
      indexes.push({
        name: index.name,
        unique: Boolean(index.unique),
        origin: index.origin,
        partial: Boolean(index.partial),
        columns: (await pragma('index_info', index.name)).map((c) => c.name),
      });
    tables.push({
      name,
      primaryKey: columns
        .filter((c) => c.pk)
        .sort((a, b) => a.pk - b.pk)
        .map((c) => c.name),
      columns,
      foreignKeys: foreignKeys.reverse(),
      indexes,
      checks: checksOf(sql),
    });
  }
  // FK の参照先が主キーを省略した場合（to=null）は主キー列で補う
  const byName = Object.fromEntries(tables.map((t) => [t.name, t]));
  for (const t of tables)
    for (const k of t.foreignKeys)
      if (k.to.some((c) => c == null)) k.to = byName[k.table].primaryKey;
  const schema = {
    source: `${dir}/*.sql（${files[0]} 〜 ${files.at(-1)}）を空のローカルD1（wrangler getPlatformProxy）へ順に適用し、sqlite_master・PRAGMA で採取。実データなし。D1にRLS・DBロール・RPCは無く、所属・担当はアプリのSQL条件で検証する。`,
    migrations: files,
    tables,
  };
  const output = 'docs/詳細設計/schema.json';
  const formatting = (await resolveConfig(output)) ?? {};
  await writeFile(
    output,
    await format(JSON.stringify(schema), { ...formatting, parser: 'json' }),
    'utf8',
  );
  console.log(
    JSON.stringify({
      migrations: files.length,
      tables: tables.length,
      columns: tables.reduce((n, t) => n + t.columns.length, 0),
      foreignKeys: tables.reduce((n, t) => n + t.foreignKeys.length, 0),
    }),
  );
} finally {
  await platform.dispose();
}
