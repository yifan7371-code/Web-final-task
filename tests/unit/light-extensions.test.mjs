import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { test, expect, vi } from 'vitest';
import { failure } from '../../functions/_shared/organizerHttp.ts';
import { drawCode } from '../../functions/_shared/checkinHttp.ts';
import { commentText } from '../../functions/_shared/commentsHttp.ts';

test('M08 确定性验证拒绝抽样与前导零', () => {
  const values = [1048575, 12345, 0, 999999];
  const mock = vi
    .spyOn(crypto, 'getRandomValues')
    .mockImplementation((array) => {
      array[0] = values.shift();
      return array;
    });
  try {
    expect(drawCode()).toBe('012345');
    expect(drawCode()).toBe('000000');
    expect(drawCode()).toBe('999999');
    expect(mock).toHaveBeenCalledTimes(4);
  } finally {
    mock.mockRestore();
  }
});
test('M07 去除首尾空白，按 Unicode 码点计数，保留换行与字面字符', () => {
  expect(commentText('  中\n🌙<>  ')).toBe('中\n🌙<>');
  expect(commentText('🌙'.repeat(300))).toBe('🌙'.repeat(300));
  for (const v of [
    '🌙'.repeat(301),
    '\u2800\u200D',
    '\u0000你好',
    '\ud800',
    123,
    false,
    {},
  ])
    expect(() => commentText(v)).toThrow();
});

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  for (const f of readdirSync('migrations')
    .filter((f) => /^000[1-7]_/.test(f))
    .sort())
    db.exec(readFileSync('migrations/' + f, 'utf8'));
  db.exec(readFileSync('migrations/0008_light_extensions.sql', 'utf8'));
  return db;
}

test('M01 空库顺序升级后保留原触发器，复合外键拒绝错场和错人，签到与收藏去重', () => {
  const db = database();
  try {
    db.exec(`INSERT INTO users VALUES ('p','play','乙','unused',1,0), ('h','host','甲','unused',1,0);
 INSERT INTO activities(id,title,category,location,description,start_time,end_time,capacity,waitlist_limit,check_in_enabled,organizer_id,create_request_id,create_hash,created_at)
 VALUES('a','活动','club','北','介绍',10,100,1,1,1,'h','make','ok',1), ('b','课','club','南','介绍',10,100,1,1,0,'h','second','ok',1);
 INSERT INTO activity_requests VALUES('join','p','enroll','a','ok','a',2,1,2);
 INSERT INTO enrollments(id,user_id,account_id,activity_id,status,join_request_id) VALUES('e','p','p','a','enrolled','join');
 INSERT INTO bookmarks VALUES('p','a',3);`);
    expect(db.prepare('SELECT count(*) n FROM activity_requests').get().n).toBe(
      3,
    );
    expect(() => db.exec("INSERT INTO bookmarks VALUES('p','a',4)")).toThrow();
    const insert = db.prepare(
      "INSERT INTO activity_checkins VALUES('e',?,?,?, ?,4)",
    );
    for (const args of [
      ['b', 'p', 'code', 'p'],
      ['a', 'h', 'code', 'h'],
      ['a', 'p', 'scan', 'p'],
      ['a', 'p', 'code', 'h'],
      ['a', 'p', 'manual', 'p'],
    ])
      expect(() => insert.run(...args)).toThrow();
    insert.run('a', 'p', 'manual', 'h');
    expect(() => insert.run('a', 'p', 'code', 'p')).toThrow();
    expect(() =>
      db.exec("UPDATE activities SET end_time=101 WHERE id='a'"),
    ).toThrow(/active_checkin/);
    db.exec("UPDATE activities SET location='西' WHERE id='a'");
    expect(() =>
      db.exec("UPDATE activities SET check_in_enabled=0 WHERE id='a'"),
    ).toThrow();
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally {
    db.close();
  }
});

test('改期按完整签到约束名识别冲突，兼容不同 D1 包装且不误判其他故障', async () => {
  const name = 'active_checkin_blocks_reschedule';
  const wrapped = new Error(
    'D1 query failed: ' + name + ' (SQLITE_CONSTRAINT)',
  );
  const conflict = failure(wrapped, true);
  expect(conflict.status).toBe(409);
  expect((await conflict.json()).code).toBe('ACTIVE_CHECKINS');
  for (const response of [
    failure(wrapped, false),
    failure(new Error('D1 unavailable'), true),
    failure(new Error(name + '_failed'), true),
    failure({ message: name }, true),
  ]) {
    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe('MANAGEMENT_UNAVAILABLE');
  }
});
