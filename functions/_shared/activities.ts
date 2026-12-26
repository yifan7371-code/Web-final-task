import {
  isPublicActivity,
  type PublicActivity,
} from '../../src/types/publicActivity';

// 只选公开字段，人数由同一条查询聚合，既不读也不拼装个人名单。
const projection = `
  SELECT a.id, a.title, a.category, a.description, a.location,
         a.start_time AS startTime, a.end_time AS endTime,
         a.capacity, a.waitlist_limit AS waitlistLimit, a.rev,
         a.check_in_enabled AS checkInEnabled,
         COUNT(CASE WHEN e.status = 'enrolled' THEN 1 END) AS enrolled,
         COUNT(CASE WHEN e.status = 'waitlisted' THEN 1 END) AS waitlisted
    FROM activities a LEFT JOIN enrollments e ON e.activity_id = a.id`;

type Row = Omit<
  PublicActivity,
  'remaining' | 'eligibility' | 'checkInEnabled'
> & {
  checkInEnabled: number;
};

function toPublic(row: Row): PublicActivity {
  if (row.checkInEnabled !== 0 && row.checkInEnabled !== 1)
    throw new Error('签到设置无效');
  const data = {
    ...row,
    remaining: row.capacity - row.enrolled,
    checkInEnabled: row.checkInEnabled === 1,
    eligibility: 'LOGIN_REQUIRED',
  };
  if (!isPublicActivity(data)) throw new Error('活动数据无效');
  return data;
}

export async function listActivities(db: D1Database) {
  const { results } = await db
    .prepare(projection + ' GROUP BY a.id ORDER BY a.start_time, a.id')
    .all<Row>();
  return results.map(toPublic);
}

export async function findActivity(db: D1Database, id: string) {
  const row = await db
    .prepare(projection + ' WHERE a.id = ? GROUP BY a.id')
    .bind(id)
    .first<Row>();
  return row ? toPublic(row) : null;
}
