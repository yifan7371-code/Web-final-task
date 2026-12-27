import { isActivityId } from '../../src/domain/validators';
import { displayedNickname } from '../../src/types/account';
import { AuthError, authJson, invalid, readFields } from './authHttp';
import { currentSession, requireSession } from './sessions';
import {
  lightRequest,
  missingEvent,
  privateBatch,
  type Session,
} from './meHttp';

export function commentText(value: unknown) {
  if (typeof value !== 'string') invalid();
  const text = value.trim();
  if (
    !displayedNickname(text) ||
    /[\p{Cs}\u0000]/u.test(text) ||
    Array.from(text).length > 300
  )
    invalid('请输入 1～300 字的可见评论。');
  return text;
}
function present(row: Record<string, unknown>) {
  const { id, activityId, content, nickname, createdAt } = row;
  if (typeof nickname !== 'string') throw new Error();
  return {
    id,
    activityId,
    content,
    nickname: displayedNickname(nickname) || '活动成员',
    createdAt,
    isOrganizer: row.isOrganizer === 1,
    canDelete: row.canDelete === 1,
  };
}
async function list(db: D1Database, request: Request, id: string) {
  const viewer = await currentSession(db, request);
  // LEFT JOIN 区分空列表和活动不存在。公开响应不带用户编号。
  const { results } = await db
    .prepare(
      `SELECT c.id,a.id activityId,c.content,c.nickname,c.created_at createdAt,
 c.is_organizer isOrganizer, (? IN (a.organizer_id,c.user_id)) canDelete
 FROM activities a LEFT JOIN activity_comments c ON c.activity_id=a.id
 WHERE a.id=? ORDER BY c.created_at,c.id`,
    )
    .bind(viewer?.account.id ?? null, id)
    .all<Record<string, unknown>>();
  if (!results.length) missingEvent();
  return authJson(results.filter((row) => row.id !== null).map(present));
}
async function publish(
  db: D1Database,
  viewer: Session,
  id: string,
  content: string,
) {
  const [event, rows] = await privateBatch(
    db,
    viewer,
    ['SELECT 1 FROM activities WHERE id=?', id],
    [
      `INSERT INTO activity_comments(id,activity_id,user_id,nickname,is_organizer,content,created_at)
 SELECT ?,a.id,actor.id,actor.nickname,a.organizer_id IS actor.id,?,? FROM actor JOIN activities a ON a.id=?
 RETURNING id,activity_id activityId,nickname,is_organizer isOrganizer,content,created_at createdAt,1 canDelete`,
      crypto.randomUUID(),
      content,
      Date.now(),
      id,
    ],
  );
  if (!event.length) missingEvent();
  if (!rows.length) throw new Error();
  return authJson(present(rows[0]), undefined, 201);
}
async function remove(
  db: D1Database,
  viewer: Session,
  id: string,
  cid: string,
) {
  const [found, deleted] = await privateBatch(
    db,
    viewer,
    [
      `SELECT actor.id IN (c.user_id,a.organizer_id) allowed FROM actor JOIN activity_comments c
 JOIN activities a ON a.id=c.activity_id WHERE a.id=? AND c.id=?`,
      id,
      cid,
    ],
    [
      `DELETE FROM activity_comments WHERE activity_id=? AND id=? AND
 (SELECT id FROM actor) IN(user_id,(SELECT organizer_id FROM activities WHERE id=activity_id)) RETURNING id`,
      id,
      cid,
    ],
  );
  if (!found.length)
    throw new AuthError(404, 'COMMENT_NOT_FOUND', '评论不存在。');
  if (!found[0].allowed)
    throw new AuthError(
      403,
      'COMMENT_FORBIDDEN',
      '只有作者或本场发起人可删除。',
    );
  if (!deleted.length) throw new Error();
  return authJson({ id: cid, deleted: true });
}
export async function commentsRoute(
  db: D1Database,
  request: Request,
  path: string,
) {
  const match = /^\/api\/activities\/([^/]+)\/comments(?:\/([^/]+))?$/.exec(
    path,
  );
  if (!match) return null;
  const [, id, cid] = match;
  return lightRequest(request, cid ? ['DELETE'] : ['GET', 'POST'], async () => {
    if (!isActivityId(id) || (cid && !isActivityId(cid))) invalid();
    if (request.method === 'GET') return list(db, request, id);
    const viewer = await requireSession(db, request);
    const fields = await readFields(request, cid ? [] : ['content']);
    return cid
      ? remove(db, viewer, id, cid)
      : publish(db, viewer, id, commentText(fields.content));
  });
}
