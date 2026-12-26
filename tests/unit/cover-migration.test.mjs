import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { expect, test } from 'vitest';

test('0005 增量升级保留 0004 的旧表内容和历史无主活动', () => {
  const db = new DatabaseSync(':memory:');
  try {
    for (const name of readdirSync('migrations')
      .filter((x) => /^000[1-4]_/.test(x))
      .sort())
      db.exec(readFileSync('migrations/' + name, 'utf8'));
    db.exec(readFileSync('scripts/seed-preview.sql', 'utf8'));
    db.exec(`INSERT INTO users VALUES('member','demo','同学','unused',1,0);
 INSERT INTO sessions VALUES('dummy','member',1,1);
 INSERT INTO auth_limits VALUES('sample',1,1);
 INSERT INTO activities(id,title,category,description,location,start_time,end_time,capacity,waitlist_limit,organizer_id,created_at,create_request_id,create_hash)
 VALUES('owned','示例','sports','分组','球场',1,2,20,4,'member',0,'created','sample');`);
    const tables = [
      'activities',
      'enrollments',
      'users',
      'sessions',
      'auth_limits',
      'activity_requests',
    ];
    const snapshot = () =>
      tables.map((name) =>
        db.prepare('SELECT * FROM ' + name + ' ORDER BY rowid').all(),
      );
    const before = snapshot();
    expect(before.every((rows) => rows.length > 0)).toBe(true);
    db.exec(readFileSync('migrations/0005_activity_covers.sql', 'utf8'));
    expect(isDeepStrictEqual(before, snapshot())).toBe(true);
    expect(db.prepare('SELECT count(*) n FROM activity_covers').get().n).toBe(
      0,
    );
    expect(
      db
        .prepare('SELECT count(*) n FROM activities WHERE organizer_id IS NULL')
        .get().n,
    ).toBe(2);
  } finally {
    db.close();
  }
});
