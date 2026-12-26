import { test } from '@playwright/test';
import { readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { check, device, local, sample } from '../../scripts/account-checks.mjs';
import {
  invisibleCases,
  textFields,
  visibleInput,
  visibleSaved,
} from './visible-text.mjs';
import {
  reviewCreation,
  draft,
  member,
  receiptPath,
  mine,
  confirmReceipt,
  confirmPublic,
} from '../../scripts/creation-checks.mjs';

const endpoint = 'activities';
const create = (send, data, status = 201, headers) =>
  send('POST', endpoint, status, data, headers);

// 读取同一个请求编号的落库结果，不把编号或私有字段写进报告。
function rowCounts(db, requestId) {
  return db
    .prepare(
      `SELECT
    (SELECT count(*) FROM activities WHERE create_request_id=?) AS activities,
    (SELECT count(*) FROM activity_requests WHERE request_id=?) AS receipts`,
    )
    .get(requestId, requestId);
}

// 只打开本轮 Playwright 生成的隔离 D1 文件，不触碰开发库和任何部署。
async function inspect(info, run) {
  const dir = info.config.metadata.dbDir;
  check(/^\.local\/d1-tests\/\d+$/.test(dir));
  const files = readdirSync(dir, { recursive: true }).filter(
    (name) => name.endsWith('.sqlite') && name.includes('D1DatabaseObject'),
  );
  let found = false;
  for (const name of files) {
    const db = new DatabaseSync(join(dir, name));
    try {
      if (
        !db
          .prepare("SELECT 1 FROM sqlite_master WHERE name='activity_requests'")
          .get()
      )
        continue;
      found = true;
      await run(db);
    } finally {
      db.close();
    }
  }
  check(found);
}

function counts(db, data, expected) {
  const { n } = db
    .prepare('SELECT count(*) n FROM activities WHERE create_request_id=?')
    .get(data.requestId);
  const { m } = db
    .prepare('SELECT count(*) m FROM activity_requests WHERE request_id=?')
    .get(data.requestId);
  check(n === expected && m === expected);
  console.log('creation rows', n, 'receipt rows', m);
}

test('可见文本：三个必填字段的纯不可见输入不得留下活动或回执，改正后可复用编号', async ({}, info) => {
  const send = await member(local);
  await inspect(info, async (db) => {
    const corrections = [];
    let rejected = 0;
    for (const field of textFields) {
      for (const { label, value } of invisibleCases) {
        const form = { ...draft(), ...visibleInput };
        // 原版复现要跑完全部组合。末尾同时检查错误契约和每个编号的两张表。
        const response = await create(
          send,
          { ...form, [field]: value },
          [201, 400],
        );
        const { activities, receipts } = rowCounts(db, form.requestId);
        console.log(
          field,
          label,
          response.status,
          response.code ?? 'created',
          activities,
          receipts,
        );
        if (
          response.status === 400 &&
          response.code === 'INVALID_INPUT' &&
          activities === 0 &&
          receipts === 0
        )
          rejected++;
        corrections.push(form);
      }
    }
    check(rejected === textFields.length * invisibleCases.length);
    // 先确认所有非法输入零写入，再用每次原编号更正、重放，防止无效输入占住编号。
    for (const form of corrections) {
      const saved = confirmReceipt(await create(send, form), form);
      const normalized = { ...form, ...visibleSaved };
      confirmReceipt(await create(send, normalized, 200), normalized, saved);
      confirmReceipt(await send('GET', receiptPath(form), 200), form, saved);
      const { activities, receipts } = rowCounts(db, form.requestId);
      check(activities === 1 && receipts === 1);
      const detail = await send('GET', endpoint + '/' + saved.activityId, 200);
      confirmPublic(detail.data, normalized, saved.activityId);
    }
    const hosted = await send('GET', mine, 200);
    check(
      hosted.data.length === rejected &&
        hosted.data.every(
          (item) =>
            item.title === visibleSaved.title &&
            item.location === visibleSaved.location,
        ),
    );
    console.log('corrected and replayed once per original key', rejected);
  });
});

test('访客、过期会话、跨站与伪造身份均不能发布或读取私有摘要', async ({}, info) => {
  const visitor = device(local);
  const data = draft();
  check((await create(visitor, data, 401)).code === 'LOGIN_REQUIRED');
  await visitor('GET', mine, 401);
  await visitor('GET', receiptPath(data), 401);
  const send = device(local);
  const user = sample();
  await send('POST', 'users', 201, user);
  await create(send, data, 403, { Origin: 'https://example.invalid' });
  await create(send, data, 403, { 'Sec-Fetch-Site': 'cross-site' });
  for (const field of [
    'id',
    'organizerId',
    'organizerName',
    'userId',
    'rev',
    'status',
    'createdAt',
    'now',
    'coverUrl',
  ]) {
    await create(send, { ...data, [field]: 'forged' }, 400);
  }
  await send('GET', mine + '?userId=other', 400);
  await inspect(info, async (db) => {
    db.prepare(
      'UPDATE sessions SET expires_at=0 WHERE user_id=(SELECT id FROM users WHERE username=?)',
    ).run(user.username);
    await create(send, data, 401);
    await send('GET', mine, 401);
    counts(db, data, 0);
  });
});

test('拒绝非法字段、非布尔签到方式、过去和倒置时间及无效名额', async ({}, info) => {
  const send = await member(local);
  const data = draft();
  const invalid = [
    { title: '   ' },
    { location: '\u200b' },
    { description: '' },
    { category: 'other' },
    { title: 7 },
    { startTime: 1 },
    { startTime: data.endTime },
    { endTime: data.startTime - 1 },
    { endTime: 9e15 },
    { startTime: String(data.startTime) },
    { capacity: 0 },
    { capacity: -1 },
    { capacity: 2.5 },
    { capacity: '8' },
    { capacity: Number.MAX_SAFE_INTEGER + 1 },
    { waitlistLimit: 0 },
    { waitlistLimit: 6 },
    { waitlistLimit: 1.5 },
    { requestId: '' },
    { requestId: '../other' },
    { requestId: undefined },
    ...['false', 'true', 0, 1, null, {}, []].map((checkInEnabled) => ({
      checkInEnabled,
    })),
  ];
  for (const patch of invalid)
    check(
      (await create(send, { ...data, ...patch }, 400)).code === 'INVALID_INPUT',
    );
  await create(send, { ...data, startTime: 100 }, 400, {
    'X-Business-Offset': '-9999999999999',
  });
  await inspect(info, async (db) => counts(db, data, 0));
});

test('并发重放只建一场，内容变化冲突，其他账号无法查看结果或认领', async ({}, info) => {
  const first = await member(local);
  const other = await member(local);
  const data = draft();
  const results = await Promise.all(
    Array.from({ length: 8 }, () => create(first, data, [200, 201])),
  );
  check(results.filter((x) => x.status === 201).length === 1);
  const created = confirmReceipt(results[0], data);
  for (const result of results) confirmReceipt(result, data, created);
  // 顺序、边缘空格和显式 false 与原请求等价。
  const normalized = {
    checkInEnabled: false,
    ...data,
    title: '  ' + data.title + ' ',
  };
  confirmReceipt(await create(first, normalized, 200), data, created);
  for (const patch of [
    { checkInEnabled: true },
    { capacity: 15 },
    { title: '不同场次' },
  ]) {
    check(
      (await create(first, { ...data, ...patch }, 409)).code ===
        'REQUEST_CONFLICT',
    );
  }
  await create(other, data, 409);
  await other('GET', receiptPath(data), 404);
  await other('GET', receiptPath(draft()), 404);
  check((await other('GET', mine, 200)).data.length === 0);
  check((await first('GET', mine, 200)).data[0].id === created.activityId);
  confirmReceipt(await first('GET', receiptPath(data), 200), data, created);
  const publicData = await other(
    'GET',
    endpoint + '/' + created.activityId,
    200,
  );
  confirmPublic(publicData.data, data, created.activityId);
  await inspect(info, async (db) => {
    counts(db, data, 1);
    const row = db
      .prepare(
        `SELECT a.id,a.status,a.created_at,a.organizer_id=r.actor_id AS owner
      FROM activities a JOIN activity_requests r ON a.id=r.activity_id WHERE r.request_id=?`,
      )
      .get(data.requestId);
    check(
      row.id === created.activityId &&
        row.status === 'open' &&
        row.owner === 1 &&
        row.created_at > 0,
    );
    let rejected = false;
    try {
      db.prepare('UPDATE activities SET check_in_enabled=1 WHERE id=?').run(
        row.id,
      );
    } catch {
      rejected = true;
    }
    check(
      rejected &&
        db
          .prepare('SELECT check_in_enabled n FROM activities WHERE id=?')
          .get(row.id).n === 0,
    );
  });
});

test('回执写入中止或被忽略均整场回滚，恢复后原编号重试成功', async ({}, info) => {
  const send = await member(local);
  const data = draft(true);
  await inspect(info, async (db) => {
    for (const fault of ["ABORT, 'receipt_failed'", 'IGNORE']) {
      db.exec(
        'CREATE TRIGGER test_fault BEFORE INSERT ON activity_requests BEGIN SELECT RAISE(' +
          fault +
          '); END',
      );
      try {
        check((await create(send, data, 503)).code === 'ACTIVITY_UNAVAILABLE');
        counts(db, data, 0);
        await send('GET', receiptPath(data), 404);
      } finally {
        db.exec('DROP TRIGGER test_fault');
      }
    }
    const receipt = confirmReceipt(await create(send, data), data);
    confirmReceipt(await send('GET', receiptPath(data), 200), data, receipt);
    counts(db, data, 1);
  });
});

test('受控验收流程在本地临时库完整跑通', async () => {
  await reviewCreation(local);
});

test('同编号同时提交不同内容，只有一份结果生效，访客只读到公开字段', async ({}, info) => {
  const owner = await member(local);
  const original = draft();
  const changed = { ...original, title: '另一个标题', checkInEnabled: true };
  const attempts = [original, changed];
  const results = await Promise.all(
    attempts.map((input) => create(owner, input, [201, 409])),
  );
  const winner = results.findIndex((result) => result.status === 201);
  check(winner >= 0 && results[1 - winner].code === 'REQUEST_CONFLICT');
  const form = attempts[winner];
  const saved = confirmReceipt(results[winner], form);
  const visitor = device(local);
  const { data } = await visitor('GET', endpoint + '/' + saved.activityId, 200);
  check(data.eligibility === 'LOGIN_REQUIRED');
  confirmPublic(data, form, saved.activityId);
  await inspect(info, async (db) => counts(db, form, 1));
});

test('开场后仍能重放已成功请求并保留初始版本，不能新建过去的活动', async ({}, info) => {
  const owner = await member(local);
  const form = { ...draft(), startTime: Date.now() + 2500 };
  const saved = confirmReceipt(await create(owner, form), form);
  // 在隔离库仅更新版本，核对回执取自原快照；不提供编辑接口。
  await inspect(info, async (db) => {
    db.prepare('UPDATE activities SET rev=2 WHERE id=?').run(saved.activityId);
    await new Promise((resolve) =>
      setTimeout(resolve, Math.max(0, form.startTime - Date.now() + 100)),
    );
    confirmReceipt(await create(owner, form, 200), form, saved);
    confirmReceipt(await owner('GET', receiptPath(form), 200), form, saved);
    await create(owner, { ...form, requestId: draft().requestId }, 400);
    counts(db, form, 1);
  });
});
