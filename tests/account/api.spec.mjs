import { test } from '@playwright/test';
import { readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { legacyFixture } from './legacy-fixture.mjs';
import {
  check,
  device,
  local,
  review,
  sample,
  testOrigin,
} from '../../scripts/account-checks.mjs';

test('双端注册、错误登录、改名、单端注销、改密及全端旧会话失效', async () => {
  await review(local);
});

test('并发规范化重名只有一个成功，允许重昵称，身份由服务端判定', async () => {
  const user = sample();
  const a = device(local);
  const b = device(local);
  const pair = await Promise.all([
    a('POST', 'users', [201, 409], user),
    b('POST', 'users', [201, 409], {
      ...user,
      username: ' ' + user.username.toUpperCase() + ' ',
    }),
  ]);
  check(
    pair
      .map((p) => p.status)
      .sort()
      .join() === '201,409',
  );
  const owner = pair[0].status === 201 ? a : b;
  const guest = owner === a ? b : a;
  await guest('GET', 'session', 401);
  const first = await owner('GET', 'session', 200);
  const second = await guest('POST', 'users', 201, sample());
  check(
    first.data.username === user.username && first.data.id !== second.data.id,
  );
  check(first.data.nickname === second.data.nickname);
  await owner('PATCH', 'me', 400, { nickname: '代填', userId: second.data.id });
  await owner(
    'PATCH',
    'me',
    403,
    { nickname: '代填' },
    { Origin: 'https://example.invalid' },
  );
  await owner(
    'PATCH',
    'me',
    403,
    { nickname: '代填' },
    { 'Sec-Fetch-Site': 'cross-site' },
  );
  await owner('POST', 'me/recovery-code', 404, {});
  await owner('POST', 'recovery', 404, {});
  const list = await owner('GET', 'activities', 200);
  check(
    list.data.length === 2 &&
      list.data.every((a) => a.eligibility === 'AUTHENTICATED'),
  );
  check(
    (await owner('GET', 'activities/campus-lecture', 200)).data.eligibility ===
      'AUTHENTICATED',
  );
});

test('输入上下界、保留空格、错误反馈一致和服务端限速', async () => {
  const user = sample();
  const agent = device(local);
  for (const patch of [
    { username: 'aaa' },
    { username: 'a'.repeat(21) },
    { username: 'aaa!' },
    { nickname: '  ' },
    { nickname: '名'.repeat(21) },
    { password: user.password.slice(0, 7) },
    { password: (user.password + user.password).slice(0, 65) },
  ])
    await agent('POST', 'users', 400, { ...user, ...patch });
  const long = {
    ...user,
    username: user.username.padEnd(20, '_'),
    nickname: '林'.repeat(20),
    password: (user.password + user.password).slice(0, 64),
  };
  await agent('POST', 'users', 201, long);
  await agent('POST', 'session', 200, {
    username: long.username,
    password: long.password,
  });
  const short = {
    ...sample(),
    username: sample().username.slice(3, 7),
    nickname: '林',
    password: user.password.slice(0, 8),
  };
  await agent('POST', 'users', 201, short);
  const auth = { username: long.username, password: long.password.trim() };
  const unknown = await agent('POST', 'session', 401, {
    ...auth,
    username: sample().username,
  });
  for (let i = 0; i < 5; i++)
    check((await agent('POST', 'session', 401, auth)).code === unknown.code);
  await agent('POST', 'session', 429, { ...auth, password: long.password });
});

test('8 位注册和双端登录，改为另一组 8 位后旧密码和两端旧会话失效', async () => {
  const user = sample();
  const password = user.password.slice(1, 9);
  const login = { username: user.username, password };
  const first = device(local);
  const second = device(local);
  const { data } = await first('POST', 'users', 201, { ...user, password });
  check((await second('POST', 'session', 200, login)).data.id === data.id);

  const next = '📚' + sample().password.slice(1, 8);
  const change = { currentPassword: password, newPassword: next };
  for (const patch of [
    { newPassword: password },
    { confirmPassword: password },
    { newPassword: password.slice(0, 7) },
    { newPassword: (user.password + user.password).slice(0, 65) },
  ])
    await first('PUT', 'me/password', 400, { ...change, ...patch });
  await first('PUT', 'me/password', 200, { ...change, confirmPassword: next });
  await first('GET', 'session', 401);
  await second('GET', 'session', 401);
  await second('POST', 'session', 401, login);
  const fresh = await second('POST', 'session', 200, {
    ...login,
    password: next,
  });
  check(fresh.data.id === data.id);
});

test('公网验收只接受获准的精确测试域，拒绝正式域和外部跳转', () => {
  const origin = 'https://campus-hub-yf7371-test.pages.dev';
  check(testOrigin(origin));
  check(testOrigin('https://9efd071c.campus-hub-yf7371-test.pages.dev'));
  for (const target of [
    '',
    origin + '/foo',
    origin + '.example.org',
    origin + '@example.org',
    origin.replace('-test', ''),
  ])
    check(!testOrigin(target));
});

test('临时 D1 中注册会话写入失败不会遗留账号或登录状态', async ({}, info) => {
  const dir = info.config.metadata.dbDir;
  check(/^\.local\/d1-tests\/\d+$/.test(dir));
  const files = readdirSync(dir, { recursive: true }).filter(
    (name) => name.endsWith('.sqlite') && name.includes('D1DatabaseObject'),
  );
  let exercised = false;
  for (const file of files) {
    const db = new DatabaseSync(join(dir, file));
    try {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='users'").get())
        continue;
      // 只在这次 Playwright 创建的临时库模拟 D1 第二条语句失败，不提供线上故障开关。
      const client = device(local);
      const user = sample();
      const before = db.prepare('SELECT count(*) n FROM sessions').get().n;
      for (const action of ["ABORT, 'session_write_failed'", 'IGNORE']) {
        db.exec(
          `CREATE TRIGGER local_session_fault BEFORE INSERT ON sessions BEGIN SELECT RAISE(${action}); END`,
        );
        try {
          const result = await client('POST', 'users', 503, user);
          check(result.code === 'ACCOUNT_UNAVAILABLE');
          await client('GET', 'session', 401);
          check(
            !db
              .prepare('SELECT 1 FROM users WHERE username=?')
              .get(user.username),
          );
          check(
            db.prepare('SELECT count(*) n FROM sessions').get().n === before,
          );
        } finally {
          db.exec('DROP TRIGGER local_session_fault');
        }
      }
      // 去除故障后仍可用同一用户名正常注册，防止留下被占用的半成品。
      await client('POST', 'users', 201, user);
      await client('GET', 'session', 200);
      await client('DELETE', 'session', 200);
      exercised = true;
    } finally {
      db.close();
    }
  }
  check(exercised);
});

test('独立本地 D1 记录采用独立盐，业务时间偏移不改变认证到期时间', async ({}, info) => {
  const dir = info.config.metadata.dbDir;
  check(/^\.local\/d1-tests\/\d+$/.test(dir));
  const client = device(local);
  const user = sample();
  const started = Date.now();
  await client('POST', 'users', 201, user);
  await device(local)('POST', 'users', 201, {
    ...sample(),
    password: user.password,
  });
  const files = readdirSync(dir, { recursive: true }).filter(
    (name) => name.endsWith('.sqlite') && name.includes('D1DatabaseObject'),
  );
  let inspected = false;
  for (const file of files) {
    const db = new DatabaseSync(join(dir, file));
    try {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='users'").get())
        continue;
      const counts = db
        .prepare(
          `SELECT count(*) n, count(distinct substr(password_record,length('v2:scrypt:16384:8:5:33554432:')+1,32)) salts
        FROM users WHERE password_record LIKE 'v2:scrypt:16384:8:5:33554432:%'`,
        )
        .get();
      check(counts.n >= 2 && counts.n === counts.salts);
      const row = db
        .prepare(
          `SELECT s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE username=?`,
        )
        .get(user.username);
      const week = 7 * 86400000;
      check(
        row.expires_at >= started + week && row.expires_at <= Date.now() + week,
      );
      await client('GET', 'session', 200, undefined, {
        'X-Business-Offset': '2592000000',
      });
      db.prepare(
        'UPDATE sessions SET expires_at=0 WHERE user_id=(SELECT id FROM users WHERE username=?)',
      ).run(user.username);
      await client('GET', 'session', 401, undefined, {
        'X-Business-Offset': '-2592000000',
      });
      inspected = true;
    } finally {
      db.close();
    }
  }
  check(inspected);
});

test('隔离 D1 的 v1 账号仅在确认原密码并改密后才写入 v2', async ({}, info) => {
  const dir = info.config.metadata.dbDir;
  check(/^\.local\/d1-tests\/\d+$/.test(dir));
  const files = readdirSync(dir, { recursive: true }).filter(
    (name) => name.endsWith('.sqlite') && name.includes('D1DatabaseObject'),
  );
  let exercised = false;
  for (const file of files) {
    const db = new DatabaseSync(join(dir, file));
    try {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='users'").get())
        continue;
      const { username, password, nickname } = sample();
      const id = crypto.randomUUID();
      const previous = legacyFixture(password);
      const next = '📚' + sample().password;
      // 用本轮虚构用户验证历史数据，不覆盖任何既有账号。
      db.prepare(
        'INSERT INTO users(id,username,nickname,password_record,created_at) VALUES(?,?,?,?,?)',
      ).run(id, username, nickname, previous, Date.now());
      const record = () =>
        db.prepare('SELECT password_record FROM users WHERE id=?').get(id)
          .password_record;
      const one = device(local);
      const two = device(local);
      const login = { username, password };
      await one('POST', 'session', 401, {
        username,
        password: password.trim(),
      });
      await one('POST', 'session', 200, login);
      await two('POST', 'session', 200, login);
      await one('PUT', 'me/password', 401, {
        currentPassword: password.trim(),
        newPassword: next,
      });
      check(record() === previous);
      await one('PUT', 'me/password', 200, {
        currentPassword: password,
        newPassword: next,
      });
      check(record().startsWith('v2:scrypt:16384:8:5:33554432:'));
      await one('GET', 'session', 401);
      await two('GET', 'session', 401);
      await two('POST', 'session', 401, login);
      check(
        (await two('POST', 'session', 200, { username, password: next })).data
          .id === id,
      );
      await two('DELETE', 'session', 200);
      exercised = true;
    } finally {
      db.close();
    }
  }
  check(exercised);
});
