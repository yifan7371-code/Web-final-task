import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test as base } from '@playwright/test';
import { check, device, local, sample } from '../../scripts/account-checks.mjs';
import { legacyFixture } from '../account/legacy-fixture.mjs';

// 只连接本轮 Playwright 启动的本地临时库，不从环境变量接受库路径。
export const test = base.extend({
  db: async ({ baseURL }, use, info) => {
    const dir = info.config.metadata.dbDir;
    check(baseURL === local && /^\.local\/d1-tests\/\d+$/.test(dir));
    const files = readdirSync(dir, { recursive: true }).filter(
      (name) => name.endsWith('.sqlite') && name.includes('D1DatabaseObject'),
    );
    // Wrangler 可能同时生成内部 SQLite 文件，只认唯一含账号表的业务库。
    const databases = files.filter((file) => {
      const candidate = new DatabaseSync(join(dir, file), { readOnly: true });
      try {
        return candidate
          .prepare(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'",
          )
          .get();
      } finally {
        candidate.close();
      }
    });
    check(databases.length === 1);
    const db = new DatabaseSync(join(dir, databases[0]));
    try {
      await use(db);
    } finally {
      db.close();
    }
  },
});

// v1 使用原参数生成。v2 走当前注册流程，退出后只改新建样例的昵称。
export async function historical(db, version, nickname) {
  const user = sample();
  let id;
  if (version === 'v1') {
    id = crypto.randomUUID();
    db.prepare(
      'INSERT INTO users(id,username,nickname,password_record,created_at) VALUES(?,?,?,?,?)',
    ).run(
      id,
      user.username,
      nickname,
      legacyFixture(user.password),
      Date.now(),
    );
  } else {
    const owner = device(local);
    id = (await owner('POST', 'users', 201, user)).data.id;
    await owner('DELETE', 'session', 200);
    check(
      db.prepare('UPDATE users SET nickname=? WHERE id=?').run(nickname, id)
        .changes === 1,
    );
  }
  return { id, username: user.username, password: user.password };
}

// 仅在内存内比较持久化状态，不把密码记录或会话标识送入断言报告。
export function profile(db, id) {
  return db
    .prepare(
      'SELECT nickname,auth_version,password_record,(SELECT count(*) FROM sessions WHERE user_id=users.id) AS sessions FROM users WHERE id=?',
    )
    .get(id);
}

const fillers = ['\u3164', '\uffa0', '\u2800', '\u115f', '\u1160'];
const required = '请输入至少 1 个可见字符。';
const mixed = '请去掉昵称中的空白或不可见字符。';
const long = '昵称最多 20 个可见字符，请缩短后再试。';
export const latin = 'CampusPhotography2026';
export const emoji = '👩🏽‍💻';

// 独立写出预期文案，不能从产品代码导入，否则同一条错误文案可能在两端同时通过。
export const messages = [
  ...fillers.map((value) => [value, required]),
  ['', required],
  ['   ', required],
  [' \u115f\u2800\u200d ', required],
  ['\u0301', required],
  ['\u200b', required],
  ['\u1160'.repeat(21), required],
  ['林\u202e', mixed],
  ['李\u3164同学', mixed],
  ['李 王', mixed],
  [latin + '\u2800', mixed],
  [latin, long],
  [emoji.repeat(21), long],
];

// 失败证据只统计已知旧文案及正确文案的次数，不打印任意回包或用户资料。
export function messageCheck() {
  let correct = 0;
  let previous = 0;
  return {
    compare(actual, expected) {
      if (actual === expected) correct++;
      if (actual === '昵称需为 1～20 个可见字符，请去掉空白或不可见字符。')
        previous++;
    },
    matches(label) {
      console.log(
        label,
        '提示 总数/准确/旧通用文案',
        messages.length,
        correct,
        previous,
      );
      return correct === messages.length;
    },
  };
}
export const invalid = [
  ...fillers,
  ' \u115f\u1160\u2800\u200d ',
  '李\u3164同学',
  '\u2800\u0301',
  '\u3164\ufe0f',
  '   ',
  '\u200b',
  '\u200c',
  '\u200d',
  '\u0301',
  '人\u202e',
  '人\u0000名',
  '\ud800',
  '\udfff',
  '👩🏽‍💻'.repeat(21),
];
