import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const read = (file) => readFileSync(file, 'utf8');
const upgrade = read('migrations/0004_activity_creation.sql');

test('已有 A1、A2 数据原地升级，旧账号、会话、场次、报名与签到选项保持不变', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys=ON;');
    db.exec(read('migrations/0001_activities.sql'));
    db.exec(
      "INSERT INTO activities VALUES('old','早期活动','club','例会','东楼',1,2,9,1,4)",
    );
    db.exec(read('migrations/0002_check_in.sql'));
    db.exec(read('scripts/seed-preview.sql'));
    db.exec(read('migrations/0003_accounts.sql'));
    // 纯结构夹具，不存在可登录的真实身份。只核对升级前后相同，不把行内容输出到报告。
    db.exec(`
      INSERT INTO users VALUES('fixture','fixture','同学',hex(randomblob(32)),1,10);
      INSERT INTO sessions VALUES(hex(randomblob(32)),'fixture',1,99999);
    `);
    const snapshot = () =>
      JSON.stringify(
        ['users', 'sessions', 'enrollments', 'auth_limits']
          .map((table) =>
            db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all(),
          )
          .concat(
            db
              .prepare(
                'SELECT id,title,rev,check_in_enabled FROM activities ORDER BY id',
              )
              .all(),
          ),
      );
    const before = snapshot();
    db.exec(upgrade);
    db.exec(read('scripts/seed-preview.sql'));
    expect(snapshot() === before).toBe(true);
    expect(db.prepare('PRAGMA foreign_key_check').all().length).toBe(0);
    expect(
      db
        .prepare(
          'SELECT count(*) n FROM activities WHERE organizer_id IS NULL AND created_at IS NULL',
        )
        .get().n,
    ).toBe(3);
    expect(
      db
        .prepare(
          "SELECT check_in_enabled AS flag FROM activities WHERE id='old'",
        )
        .get().flag,
    ).toBe(0);
    expect(() =>
      db.exec("UPDATE activities SET organizer_id='fixture' WHERE id='old'"),
    ).toThrow(/activity_origin_fixed/);
    expect(() =>
      db.exec(
        "UPDATE activities SET check_in_enabled=0 WHERE id='campus-lecture'",
      ),
    ).toThrow(/activity_origin_fixed/);
    expect(db.prepare('SELECT count(*) n FROM activity_requests').get().n).toBe(
      0,
    );
  } finally {
    db.close();
  }
});
