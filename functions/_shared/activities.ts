import { coverPath } from '../../src/types/activityCover';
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
         COALESCE(c.version,0) AS coverVersion,
         COUNT(CASE WHEN e.status = 'enrolled' THEN 1 END) AS enrolled,
         COUNT(CASE WHEN e.status = 'waitlisted' THEN 1 END) AS waitlisted
    FROM activities a LEFT JOIN activity_covers c ON c.activity_id=a.id
    LEFT JOIN enrollments e ON e.activity_id = a.id`;

type Row = Omit<
  PublicActivity,
  'remaining' | 'eligibility' | 'checkInEnabled' | 'coverUrl' | 'coverAlt'
> & {
  checkInEnabled: number;
};

type Eligibility = PublicActivity['eligibility'];

function toPublic(row: Row, eligibility: Eligibility): PublicActivity {
  if (row.checkInEnabled !== 0 && row.checkInEnabled !== 1)
    throw new Error('签到设置无效');
  const data = {
    ...row,
    coverUrl: row.coverVersion ? coverPath(row.id, row.coverVersion) : null,
    coverAlt: '《' + row.title + '》活动封面',
    remaining: row.capacity - row.enrolled,
    checkInEnabled: row.checkInEnabled === 1,
    eligibility,
  };
  if (!isPublicActivity(data)) throw new Error('活动数据无效');
  return data;
}

export async function listActivities(db: D1Database, eligibility: Eligibility) {
  const { results } = await db
    .prepare(projection + ' GROUP BY a.id ORDER BY a.start_time, a.id')
    .all<Row>();
  return results.map((row) => toPublic(row, eligibility));
}

export async function findActivity(
  db: D1Database,
  id: string,
  eligibility: Eligibility,
) {
  const row = await db
    .prepare(projection + ' WHERE a.id = ? GROUP BY a.id')
    .bind(id)
    .first<Row>();
  return row ? toPublic(row, eligibility) : null;
}
