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
  const { id, activityId, content, nickname, createdAt, parentId } = row;
  if (typeof nickname !== 'string') throw new Error();
  return {
    id,
    activityId,
    content,
    nickname: displayedNickname(nickname) || '活动成员',
    createdAt,
    isOrganizer: row.isOrganizer === 1,
    canDelete: row.canDelete === 1,
    ...(parentId ? { parentId } : row.canReply === 1 ? { canReply: true } : {}),
  };
}
async function list(db: D1Database, request: Request, id: string) {
  const viewerId = (await currentSession(db, request))?.account.id ?? null;
  // LEFT JOIN 区分空列表和活动不存在。公开响应不带用户编号。
  const { results } = await db
    .prepare(
      `SELECT c.id,a.id activityId,c.content,c.nickname,c.created_at createdAt,
 c.is_organizer isOrganizer, (? IN (a.organizer_id,c.user_id)) canDelete,
 c.parent_id parentId, (? = a.organizer_id) canReply
 FROM activities a LEFT JOIN activity_comments c ON c.activity_id=a.id
 WHERE a.id=? ORDER BY c.created_at,c.id`,
    )
    .bind(viewerId, viewerId, id)
    .all<Record<string, unknown>>();
  if (!results.length) missingEvent();
  return authJson(results.filter((row) => row.id !== null).map(present));
}
function missingComment(): never {
  throw new AuthError(404, 'COMMENT_NOT_FOUND', '评论不存在。');
}
// 诊断和写入在同一批事务内。INSERT 自行核验发起人、评论所属场次和层级。
const source = ` FROM actor JOIN activities a ON a.id=?
 LEFT JOIN activity_comments p ON p.activity_id=a.id AND p.id=?`;
async function publish(
  db: D1Database,
  viewer: Session,
  id: string,
  content: string,
  parentId: string | null,
) {
  const [event, rows] = await privateBatch(
    db,
    viewer,
    [
      `SELECT actor.id=a.organizer_id allowed,p.id parentId,p.parent_id grandparent${source}`,
      id,
      parentId,
    ],
    [
      `INSERT INTO activity_comments(id,activity_id,user_id,nickname,is_organizer,content,created_at,parent_id)
 SELECT ?,a.id,actor.id,actor.nickname,a.organizer_id IS actor.id,?,?,p.id${source}
 WHERE ? IS NULL OR (actor.id=a.organizer_id AND p.id IS NOT NULL AND p.parent_id IS NULL)
 RETURNING id,activity_id activityId,nickname,is_organizer isOrganizer,content,created_at createdAt,
 1 canDelete,parent_id parentId,is_organizer canReply`,
      crypto.randomUUID(),
      content,
      Date.now(),
      id,
      parentId,
      parentId,
    ],
  );
  if (!event.length) missingEvent();
  if (parentId && !event[0].parentId) missingComment();
  if (parentId && !event[0].allowed)
    throw new AuthError(403, 'COMMENT_FORBIDDEN', '只有本场发起人可回复评论。');
  if (event[0].grandparent) invalid('请直接回复原评论。');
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
  if (!found.length) missingComment();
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
    const fields = await readFields(
      request,
      cid ? [] : ['content', 'parentId'],
    );
    if (cid) return remove(db, viewer, id, cid);
    const { parentId } = fields;
    if (parentId !== undefined && !isActivityId(parentId))
      invalid('评论编号无效。');
    return publish(
      db,
      viewer,
      id,
      commentText(fields.content),
      parentId ?? null,
    );
  });
}
