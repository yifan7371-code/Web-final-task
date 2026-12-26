import { displayedNickname } from '../../src/types/account';
import { isRoster, type RosterEntry } from '../../src/types/organizer';
import { authJson, AuthError, unauthorized } from './authHttp';
import { authNow, type requireSession } from './sessions';

type Session = Awaited<ReturnType<typeof requireSession>>;
// 同一批次重验会话与归属，历史无主行和其他发起人都拿不到名单。按记录编号区分重名。
// 预览记录不按旧 user_id 猜测真实身份。顺位只按有效候补的 queue_no 计算。
const scoped = ` FROM activities a
 JOIN sessions s ON s.token_digest=? AND s.user_id=? AND s.expires_at>?
 JOIN users owner ON owner.id=s.user_id AND owner.auth_version=s.auth_version`;
const header =
  'SELECT a.status,a.rev,a.cancel_reason cancelReason,a.organizer_id=s.user_id allowed' +
  scoped +
  ' WHERE a.id=?';
const entries =
  `SELECT e.id enrollmentId,e.status,e.ended_as endedAs,
 CASE WHEN e.account_id IS NULL THEN '预览参加者' ELSE u.nickname END nickname,
 CASE WHEN e.status='waitlisted' THEN ROW_NUMBER() OVER(PARTITION BY e.status ORDER BY e.queue_no) END position` +
  scoped +
  ` JOIN enrollments e ON e.activity_id=a.id LEFT JOIN users u ON e.account_id=u.id
 WHERE a.id=? AND a.organizer_id=s.user_id
 ORDER BY CASE e.status WHEN 'enrolled' THEN 0 WHEN 'waitlisted' THEN 1 ELSE 2 END,
 position,e.created_at,e.id`;
export async function roster(db: D1Database, viewer: Session, id: string) {
  const args = [viewer.hash, viewer.account.id, authNow(), id];
  const [meta, list] = await db.batch([
    db.prepare(header).bind(...args),
    db.prepare(entries).bind(...args),
  ]);
  const row = meta.results[0] as
    | {
        status: string;
        rev: number;
        allowed: number;
        cancelReason: string | null;
      }
    | undefined;
  if (!row) unauthorized();
  if (!row.allowed)
    throw new AuthError(
      403,
      'ORGANIZER_REQUIRED',
      '只有本场发起人可以查看名单。',
    );
  const data = {
    activityId: id,
    status: row.status,
    rev: row.rev,
    cancelReason: row.cancelReason,
    entries: (list.results as RosterEntry[]).map((item) => ({
      ...item,
      nickname: displayedNickname(item.nickname) || '昵称待修改',
    })),
  };
  if (!isRoster(data)) throw new Error();
  return authJson(data);
}
