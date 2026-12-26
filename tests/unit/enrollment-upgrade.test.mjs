import { test, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
test('0005 升级保留旧表和历史，旧队列按原行序，预览身份不能转成真实报名', () => {
  const db = new DatabaseSync(':memory:');
  const read = (f) => readFileSync(f, 'utf8');
  try {
    db.exec('PRAGMA foreign_keys=ON');
    for (const f of readdirSync('migrations')
      .filter((x) => /^000[1-5]_/.test(x))
      .sort())
      db.exec(read('migrations/' + f));
    db.exec(read('scripts/seed-preview.sql'));
    db.exec(`INSERT INTO users VALUES('preview-a','demo','虚构用户','unused',1,0);
  INSERT INTO sessions VALUES('dummy','preview-a',1,1);
  INSERT INTO auth_limits VALUES('test',1,1);
  INSERT INTO activities(id,title,category,description,location,start_time,end_time,capacity,waitlist_limit,organizer_id,created_at,create_request_id,create_hash)
    VALUES('owned','联调','sports','篮球','球场',1,2,3,4,'preview-a',0,'created','sample');
  INSERT INTO cover_commits VALUES('owned',1,'upload',hex(zeroblob(32)),x'01',1);
  INSERT INTO enrollments VALUES('z','pickup-basketball','first','waitlisted'),('a','pickup-basketball','second','waitlisted');`);
    const original = () =>
      [
        'activities',
        'activity_covers',
        'users',
        'auth_limits',
        'sessions',
        'activity_requests',
      ]
        .map((t) => db.prepare('SELECT * FROM ' + t + ' ORDER BY rowid').all())
        .concat([
          db
            .prepare(
              'SELECT id,activity_id,user_id,status FROM enrollments ORDER BY rowid',
            )
            .all(),
        ]);
    const before = original();
    expect(before.every((rows) => rows.length > 0)).toBe(true);
    db.exec(read('migrations/0006_enrollments.sql'));
    expect(isDeepStrictEqual(before, original())).toBe(true);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(
      db
        .prepare(
          'SELECT id,queue_no FROM enrollments WHERE queue_no IS NOT NULL ORDER BY queue_no',
        )
        .all(),
    ).toEqual([
      { id: 'z', queue_no: 1 },
      { id: 'a', queue_no: 2 },
    ]);
    expect(
      db
        .prepare(
          'SELECT COUNT(*) n FROM enrollments WHERE account_id IS NOT NULL',
        )
        .get().n,
    ).toBe(0);
    expect(db.prepare('SELECT COUNT(*) n FROM activity_requests').get().n).toBe(
      2,
    );
    db.exec(read('scripts/seed-preview.sql'));
    expect(isDeepStrictEqual(before, original())).toBe(true);
  } finally {
    db.close();
  }
});
