import { check, device, local, sample } from '../../scripts/account-checks.mjs';
import { reviewNickname } from '../../scripts/nickname-checks.mjs';
import {
  historical,
  invalid,
  messageCheck,
  messages,
  profile,
  test,
} from './fixtures.mjs';

function totals(db) {
  return db
    .prepare(
      'SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM sessions) AS sessions',
    )
    .get();
}

test('直接注册和改名均返回准确的 400 提示，逐次核对账号及会话不变', async ({
  db,
}) => {
  const user = sample();
  const send = device(local);
  const before = totals(db);
  const signup = messageCheck();
  const rename = messageCheck();
  for (const [nickname, expected] of messages) {
    const response = await send('POST', 'users', 400, { ...user, nickname });
    check(response.code === 'INVALID_INPUT');
    signup.compare(response.inputError, expected);
    const after = totals(db);
    check(after.users === before.users && after.sessions === before.sessions);
  }
  await send('GET', 'session', 401);
  const id = (await send('POST', 'users', 201, user)).data.id;
  const original = profile(db, id);
  for (const [nickname, expected] of messages) {
    const response = await send('PATCH', 'me', 400, { nickname });
    check(response.code === 'INVALID_INPUT');
    rename.compare(response.inputError, expected);
    const row = profile(db, id);
    const after = totals(db);
    check(
      after.users === before.users + 1 &&
        after.sessions === before.sessions + 1 &&
        row.nickname === original.nickname &&
        row.auth_version === original.auth_version &&
        row.password_record === original.password_record &&
        row.sessions === 1,
    );
    check((await send('GET', 'session', 200)).data.id === id);
  }
  const results = [signup.matches('API 注册'), rename.matches('API 改名')];
  console.log(
    '非法请求 HTTP 400 INVALID_INPUT，逐次核对用户及会话不变',
    messages.length * 2,
  );
  check(results.every(Boolean));
});

test('受控验收流程仅在本地 D1 复跑，新增一个虚构账号，退出后无新增会话', async ({
  db,
}) => {
  const before = totals(db);
  await reviewNickname(local);
  const after = totals(db);
  check(after.users === before.users + 1 && after.sessions === before.sessions);
});

test('非法昵称注册全部拒绝，用户、会话零新增', async ({ db }) => {
  const before = totals(db);
  let rejected = 0;
  for (const nickname of invalid) {
    const send = device(local);
    // 先收集整组结果，便于在原实现上记录实际落库数。最终要求全部 400。
    const res = await send('POST', 'users', [400, 201], {
      ...sample(),
      nickname,
    });
    if (res.status === 400 && res.code === 'INVALID_INPUT') {
      await send('GET', 'session', 401);
      rejected++;
    }
  }
  const after = totals(db);
  console.log(
    '非法注册 总数/400/新增用户/新增会话',
    invalid.length,
    rejected,
    after.users - before.users,
    after.sessions - before.sessions,
  );
  check(
    rejected === invalid.length &&
      after.users === before.users &&
      after.sessions === before.sessions,
  );
});

test('非法改名不改变原昵称、账号版本或两端已有会话', async ({ db }) => {
  const user = sample();
  const a = device(local);
  const b = device(local);
  const id = (await a('POST', 'users', 201, user)).data.id;
  await b('POST', 'session', 200, {
    username: user.username,
    password: user.password,
  });
  const before = profile(db, id);
  let rejected = 0;
  let preserved = 0;
  for (const nickname of invalid) {
    const res = await a('PATCH', 'me', [400, 200], { nickname });
    if (res.status === 400 && res.code === 'INVALID_INPUT') rejected++;
    const row = profile(db, id);
    const first = (await a('GET', 'session', 200)).data;
    const second = (await b('GET', 'session', 200)).data;
    if (
      row.nickname === user.nickname &&
      row.auth_version === before.auth_version &&
      row.sessions === 2 &&
      [first, second].every((v) => v.id === id && v.nickname === user.nickname)
    )
      preserved++;
  }
  console.log(
    '非法改名 总数/400/原资料及两端会话不变',
    invalid.length,
    rejected,
    preserved,
  );
  check(rejected === invalid.length && preserved === invalid.length);
});

test('正常组合文字和表情可重名，越权、跨站、过期和无会话不能改名', async ({
  db,
}) => {
  const a = device(local);
  const b = device(local);
  const other = sample();
  const nickname = '👩🏽‍💻'.repeat(20);
  const first = await a('POST', 'users', 201, {
    ...sample(),
    nickname: ' ' + nickname + '　',
  });
  const second = await b('POST', 'users', 201, { ...other, nickname });
  check(
    first.data.nickname === nickname &&
      second.data.nickname === nickname &&
      first.data.id !== second.data.id,
  );
  await device(local)('POST', 'users', 409, {
    ...other,
    username: other.username.toUpperCase(),
  });
  const edit = { nickname: '小林' };
  await device(local)('PATCH', 'me', 401, edit);
  await a('PATCH', 'me', 403, edit, { Origin: 'https://example.invalid' });
  await a('PATCH', 'me', 400, { ...edit, userId: second.data.id });
  check(
    profile(db, first.data.id).nickname === nickname &&
      profile(db, second.data.id).nickname === nickname,
  );
  for (const name of ['王', 'e\u0301🇨🇳👍🏾', '旅途👨‍👩‍👧‍👦']) {
    check(
      (await a('PATCH', 'me', 200, { nickname: '　' + name + ' ' })).data
        .nickname === name,
    );
  }
  db.prepare('UPDATE sessions SET expires_at=0 WHERE user_id=?').run(
    first.data.id,
  );
  await a('PATCH', 'me', 401, edit);
  check(profile(db, first.data.id).nickname === '旅途👨‍👩‍👧‍👦');
  check((await b('GET', 'session', 200)).data.nickname === nickname);
});

for (const version of ['v1', 'v2']) {
  test(
    version + ' 旧昵称不阻碍改密，仅正确改密才更新凭据并撤销两端会话',
    async ({ db }) => {
      const nickname = version === 'v1' ? '\u115f\u1160' : '\uffa0';
      const { id, username, password } = await historical(
        db,
        version,
        nickname,
      );
      const original = profile(db, id);
      check(original.password_record.startsWith(version + ':'));
      const a = device(local);
      const b = device(local);
      const next = sample().password;
      const login = { username, password };
      for (const send of [a, b])
        check(
          (await send('POST', 'session', 200, login)).data.nickname ===
            nickname,
        );
      await a('PUT', 'me/password', 401, {
        currentPassword: sample().password,
        newPassword: next,
      });
      const unchanged = profile(db, id);
      check(
        unchanged.password_record === original.password_record &&
          unchanged.auth_version === original.auth_version &&
          unchanged.sessions === 2,
      );
      for (const send of [a, b]) await send('GET', 'session', 200);
      await a('PUT', 'me/password', 200, {
        currentPassword: password,
        newPassword: next,
      });
      const changed = profile(db, id);
      check(
        changed.password_record.startsWith('v2:') &&
          changed.password_record !== original.password_record &&
          changed.auth_version === original.auth_version + 1 &&
          changed.nickname === nickname &&
          changed.sessions === 0,
      );
      for (const send of [a, b]) await send('GET', 'session', 401);
      await b('POST', 'session', 401, login);
      const fresh = await a('POST', 'session', 200, {
        username,
        password: next,
      });
      check(fresh.data.id === id && fresh.data.nickname === nickname);
      console.log(
        version,
        '改密前/后会话数',
        unchanged.sessions,
        changed.sessions,
        '原昵称不变，旧密码拒绝，新密码登录成功',
      );
    },
  );
}
