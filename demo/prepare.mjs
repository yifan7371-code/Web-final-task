import { existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { randomBytes, createHash } from 'node:crypto';

const dir = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../.local/demo-release',
);
const name = 'campus-demo-yf7371';
const database = name + '-data';
const local = '11111111-1111-4111-8111-111111111111';
const online = process.argv[2] === 'online';
await mkdir(dir, { recursive: true });
if (!online && existsSync(join(dir, 'created.json')))
  throw new Error('已有独立云端绑定，请保留原配置。');
let id = local;
if (online) {
  const created = JSON.parse(await readFile(join(dir, 'created.json'), 'utf8'));
  if (
    created.name !== database ||
    !/^[a-f0-9-]{36}$/.test(created.uuid) ||
    created.uuid === local
  )
    throw Error('必须先创建专用演示数据库并核对 ID。');
  id = created.uuid;
}
const config = {
  name,
  pages_build_output_dir: './site',
  compatibility_date: '2026-12-01',
  compatibility_flags: ['nodejs_compat'],
  send_metrics: false,
  d1_databases: [
    {
      binding: 'DEMO_DB',
      database_name: database,
      database_id: id,
      migrations_dir: '../../migrations',
    },
  ],
};
const keyFile = join(dir, online ? 'online.key' : 'local.key');
let key;
try {
  key = await readFile(keyFile, 'utf8');
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
  key = randomBytes(24).toString('base64url');
  await writeFile(keyFile, key, { mode: 0o600, flag: 'wx' });
}
if (!/^[a-zA-Z0-9_-]{32}$/.test(key)) throw Error('请检查本机密钥。');
const hash = createHash('sha256').update(key).digest('hex');
const sql = [
  'CREATE TABLE demo_control(id INTEGER PRIMARY KEY CHECK(id=1),marker TEXT NOT NULL,offset_ms INTEGER NOT NULL DEFAULT 0,revision INTEGER NOT NULL DEFAULT 0,key_hash TEXT NOT NULL,ready INTEGER NOT NULL DEFAULT 0);',
  'CREATE TABLE demo_unlocks(token TEXT PRIMARY KEY,expires INTEGER NOT NULL);',
  "INSERT INTO demo_control(id,marker,key_hash) SELECT 1,'liyuan-demo-only-v1','" +
    hash +
    "' WHERE NOT EXISTS (SELECT 1 FROM users) AND NOT EXISTS (SELECT 1 FROM activities);",
].join('\n');
await writeFile(join(dir, 'wrangler.jsonc'), JSON.stringify(config, null, 2));
await writeFile(join(dir, online ? 'setup.sql' : 'local.sql'), sql);
console.log(online ? '已绑定新演示库' : '使用本地模拟库', database);
