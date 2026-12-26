import * as native from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { accountRoute } from '../../functions/_shared/accounts';
import { sample } from '../../scripts/account-checks.mjs';

vi.mock('node:crypto', { spy: true });

// 仅构造内存 Request，不发送网络请求。测试域、开关、观测头缺一不可。
const testSite = 'https://6ddcb725.campus-hub-yf7371-test.pages.dev';
const secretMarker = crypto.randomUUID();
let sql;
let log;
let db;

function request(site = testSite, tagged = true) {
  return new Request(site + '/api/users', {
    method: 'POST',
    headers: {
      Origin: site,
      'Content-Type': 'application/json',
      ...(tagged ? { 'X-Campus-Check': 'review-a2' } : {}),
    },
    body: JSON.stringify(sample()),
  });
}

// 用独立内存库执行真实 SQL，模拟 D1 的批量提交与回滚。另有 Wrangler 本地 D1 回归。
function connection() {
  return {
    prepare(text) {
      const statement = sql.prepare(text);
      return {
        bind(...values) {
          return {
            first: () => statement.get(...values),
            run: () => ({
              meta: { changes: statement.run(...values).changes },
            }),
          };
        },
      };
    },
    batch(entries) {
      sql.exec('BEGIN');
      try {
        const result = entries.map((entry) => entry.run());
        sql.exec('COMMIT');
        return result;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

beforeEach(() => {
  sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync('migrations/0003_accounts.sql', 'utf8'));
  db = connection();
  log = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  sql.close();
});

async function failure(stage, category, req = request()) {
  const res = await accountRoute(db, req, '/api/users', '1');
  expect(res.status).toBe(503);
  expect(res.headers.has('set-cookie')).toBe(false);
  const exposed = await res.json();
  // 失败输出仅断言布尔值，测试框架也不能把异常原文或凭据写进报告。
  expect(
    exposed.code === 'ACCOUNT_UNAVAILABLE' &&
      exposed.error === '暂时无法处理账号请求，请稍后重试。',
  ).toBe(true);
  expect(Object.keys(exposed).sort().join()).toBe('code,error,ok');
  expect(log.mock.calls.length).toBe(1);
  const [line] = log.mock.calls[0];
  const item = JSON.parse(line);
  expect(log.mock.calls[0].length).toBe(1);
  expect(Object.keys(item).sort().join()).toBe(
    'category,event,reference,stage,status',
  );
  expect(item.event === 'signup_failure' && item.status === 503).toBe(true);
  expect(item.stage === stage && item.category === category).toBe(true);
  expect(
    /^[a-f0-9-]{36}$/.test(item.reference) &&
      item.reference === res.headers.get('X-Campus-Reference'),
  ).toBe(true);
  expect(line.includes(secretMarker)).toBe(false);
  for (const table of ['users', 'sessions'])
    expect(sql.prepare('SELECT count(*) n FROM ' + table).get().n).toBe(0);
}

test('默认关闭，非测试域、缺少标记和开关关闭时只返回统一错误', async () => {
  for (const [origin, tagged, flag] of [
    [testSite, true, undefined],
    [testSite, true, '0'],
    [testSite, false, '1'],
    ['https://example.invalid', true, '1'],
    [testSite + '.example.invalid', true, '1'],
  ]) {
    const res = await accountRoute(
      undefined,
      request(origin, tagged),
      '/api/users',
      flag,
    );
    expect(res.status).toBe(503);
    expect(res.headers.has('X-Campus-Reference')).toBe(false);
  }
  expect(log.mock.calls.length).toBe(0);
});

test('即使带观测标记，来源校验与限速也不放行', async () => {
  const cross = request();
  cross.headers.set('Origin', 'https://example.invalid');
  expect((await accountRoute(db, cross, '/api/users', '1')).status).toBe(403);
  db.prepare = () => ({ bind: () => ({ first: () => null }) });
  expect((await accountRoute(db, request(), '/api/users', '1')).status).toBe(
    429,
  );
  expect(log.mock.calls.length).toBe(0);
});

test('输入阶段非预期异常不透传', async () => {
  const req = request();
  vi.spyOn(req.headers, 'get').mockImplementationOnce(() => {
    throw new TypeError(secretMarker);
  });
  await failure('input', 'TYPE_ERROR', req);
});

test('缺少绑定', async () => {
  db = undefined;
  await failure('binding', 'D1_BINDING');
});

test('限速表尚未迁移', async () => {
  sql.exec('DROP TABLE auth_limits');
  await failure('source_limit', 'D1_SCHEMA');
});

// 模拟异步回调与同步拒绝两种原生接口失败，不在报告里展示参数。
function rejectScrypt(error) {
  native.scrypt.mockImplementationOnce((...args) => args.at(-1)(error));
}

test('运行时不支持原生派生', async () => {
  native.scrypt.mockImplementationOnce(() => {
    throw new DOMException(secretMarker, 'NotSupportedError');
  });
  await failure('scrypt_derive', 'NOT_SUPPORTED');
});

test('派生参数被拒时不降级', async () => {
  rejectScrypt(new Error('Invalid scrypt params ' + secretMarker));
  await failure('scrypt_derive', 'KDF_PARAMETERS');
  const calls = native.scrypt.mock.calls;
  const options = calls[0][3];
  expect(
    calls.length === 1 &&
      options.N === 16384 &&
      options.r === 8 &&
      options.p === 5 &&
      options.maxmem === 33554432,
  ).toBe(true);
});

test('显式资源限制与不明错误分开', async () => {
  rejectScrypt(new Error('CPU time limit ' + secretMarker));
  await failure('scrypt_derive', 'RESOURCE_LIMIT');
});

test('生成会话的摘要异常发生在写入前', async () => {
  vi.spyOn(crypto.subtle, 'digest')
    .mockImplementationOnce(async () => new ArrayBuffer(32))
    .mockRejectedValueOnce(new DOMException(secretMarker, 'OperationError'));
  await failure('session_prepare', 'OPERATION_ERROR');
});

test('成功响应编码异常不应提交账号', async () => {
  vi.spyOn(Response, 'json').mockImplementationOnce(() => {
    throw new TypeError(secretMarker);
  });
  await failure('response_prepare', 'TYPE_ERROR');
});

test('批量 SQL 执行异常只报告固定类别', async () => {
  db.batch = () => {
    throw new Error('D1_ERROR: ' + secretMarker);
  };
  await failure('account_batch', 'D1_SQL');
});

test('会话写入失败整批回滚', async () => {
  sql.exec(
    "CREATE TRIGGER fail BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'session_write_failed'); END",
  );
  await failure('account_batch', 'D1_SESSION');
});

test('会话写入被忽略时也不能留下半个账号', async () => {
  sql.exec(
    'CREATE TRIGGER skip BEFORE INSERT ON sessions BEGIN SELECT RAISE(IGNORE); END',
  );
  await failure('batch_result', 'D1_SESSION');
});

test('无可识别原因的错误不能猜测为 CPU 超限', async () => {
  db.batch = () => {
    throw new Error(secretMarker);
  };
  await failure('account_batch', 'UNCLASSIFIED');
});
