import { check, device, sample } from './account-checks.mjs';

export async function reviewNickname(origin) {
  const first = device(origin, 'review-nickname');
  const second = device(origin, 'review-nickname');
  const user = sample();
  const changed = '校园e\u0301👩🏽‍💻';
  const blanks = [
    '\u3164',
    '\uffa0',
    '\u2800',
    '\u115f',
    '\u1160',
    ' \u115f\u2800\u200d ',
    '   ',
  ];
  // 公网复验只比较固定预期，不打印服务端原始响应。
  const invalid = [
    ...blanks.map((text) => [text, '请输入至少 1 个可见字符。']),
    ['李\u3164同学', '请去掉昵称中的空白或不可见字符。'],
    ['CampusPhotography2026', '昵称最多 20 个可见字符，请缩短后再试。'],
    ['👩🏽‍💻'.repeat(21), '昵称最多 20 个可见字符，请缩短后再试。'],
  ];

  // 复用本次生成的用户名，确认非法注册不会占用它，也不会把访客变为已登录。
  for (const [nickname, expected] of invalid) {
    const denied = await first('POST', 'users', 400, { ...user, nickname });
    check(denied.code === 'INVALID_INPUT' && denied.inputError === expected);
  }
  await first('GET', 'session', 401);
  const registered = await first('POST', 'users', 201, user);
  const id = registered.data.id;
  const verify = (result, nickname) => {
    const data = result.data;
    check(
      id &&
        data.id === id &&
        data.username === user.username &&
        data.nickname === nickname,
    );
  };
  verify(registered, user.nickname);
  const login = await second('POST', 'session', 200, {
    username: user.username,
    password: user.password,
  });
  verify(login, user.nickname);
  for (const [nickname, expected] of invalid) {
    const denied = await first('PATCH', 'me', 400, { nickname });
    check(denied.code === 'INVALID_INPUT' && denied.inputError === expected);
    verify(await second('GET', 'session', 200), user.nickname);
  }
  verify(await first('GET', 'session', 200), user.nickname);
  verify(
    await first('PATCH', 'me', 200, { nickname: ' ' + changed + ' ' }),
    changed,
  );
  for (const send of [first, second]) {
    verify(await send('GET', 'session', 200), changed);
    await send('DELETE', 'session', 200);
    await send('GET', 'session', 401);
  }
}
