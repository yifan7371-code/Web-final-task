import type {
  Activity,
  EnrollmentRecord,
  StoreSnapshot,
  NotificationItem,
} from '../../src/types';
import { isObject } from '../../src/types/publicActivity';
import type { EnrollmentResult } from '../../src/types/participation';
import type { ManagementReceipt } from '../../src/types/organizer';
import { sweepExpiredWaitlists } from '../../src/domain/enrollment';
import { authNow, type currentSession } from './sessions';
import { authJson, unauthorized } from './authHttp';

export type Viewer = Awaited<ReturnType<typeof currentSession>>;
export type EventRow = Activity & {
  rev: number;
  checkInEnabled: number;
  coverVersion: number;
  lastNo: number;
};
type Member = EnrollmentRecord & {
  joinRequestId: string | null;
  skipped: number;
};
type Saved = {
  owner: string;
  activityId: string;
  operation: string;
  hash: string;
  result: string | null;
};
export interface State extends StoreSnapshot {
  activities: EventRow[];
  enrollments: Member[];
  revision: number;
  saved?: Saved;
  now: number;
}
export interface Plan {
  snapshot: StoreSnapshot;
  result?: EnrollmentResult | ManagementReceipt;
  management?: { event: Activity; recipients: number };
  hash?: string;
}
const sessionSql = `SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id
  WHERE s.token_digest=? AND s.user_id=? AND s.auth_version=u.auth_version AND s.expires_at>?`;
const eventsSql = `SELECT a.id,a.title,a.category,a.location,a.description,a.status,
  a.start_time startTime,a.end_time endTime,a.capacity,a.waitlist_limit waitlistLimit,
  a.rev,a.check_in_enabled checkInEnabled,COALESCE(c.version,0) coverVersion,
  COALESCE((SELECT MAX(queue_no) FROM enrollments WHERE activity_id=a.id),0) lastNo,
  COALESCE(a.organizer_id,'') organizerId,'' organizerName,'' coverUrl,'' coverAlt,COALESCE(a.created_at,0) createdAt
  FROM activities a LEFT JOIN activity_covers c ON c.activity_id=a.id ORDER BY a.start_time,a.id`;
// 域内只使用有效记录。预览账号使用单独命名空间，不与真实用户共享身份。
// 不读取账号资料、封面二进制、登录凭据或通知正文。
const membersSql = `SELECT e.id,e.activity_id activityId,
  COALESCE(e.account_id,'preview:'||e.user_id) userId,'' userName,e.status,
  e.queue_no queueNo,e.join_request_id joinRequestId,
  COALESCE(e.created_at,0) createdAt,COALESCE(e.updated_at,0) updatedAt,
  EXISTS(SELECT 1 FROM enrollment_notifications n WHERE n.enrollment_id=e.id
    AND n.kind='waitlist_skipped_conflict') skipped
  FROM enrollments e WHERE e.status IN ('enrolled','waitlisted')`;
const savedSql = `SELECT r.actor_id owner,r.operation,r.activity_id activityId,r.content_hash hash,x.result
  FROM activity_requests r LEFT JOIN enrollment_results x ON r.request_id=x.request_id
  WHERE r.request_id=?`;
function skipMarker(r: Member): NotificationItem {
  return {
    id: 'waitlist_skipped_conflict-' + r.id,
    type: 'waitlist_skipped_conflict',
    userId: r.userId,
    activityId: r.activityId,
    message: '',
    read: false,
    createdAt: 0,
  };
}
async function load(
  db: D1Database,
  viewer: Viewer,
  key: string | null,
  clock: () => number,
  reads: D1PreparedStatement[],
) {
  // 本人日程、到场等只读投影也必须与资格同批。单独签到不会推进报名版本。
  const [head, events, members, saved, ...extra] = await db.batch([
    db
      .prepare(
        'SELECT revision,EXISTS(' +
          sessionSql +
          ') valid FROM enrollment_epoch',
      )
      .bind(viewer?.hash ?? null, viewer?.account.id ?? null, authNow()),
    db.prepare(eventsSql),
    db.prepare(membersSql),
    db.prepare(savedSql).bind(key),
    ...reads,
  ]);
  const meta = head.results[0] as { valid: number; revision: number };
  if (viewer && !meta.valid) unauthorized();
  const enrollments = members.results as Member[];
  const state: State = {
    revision: Number(meta.revision),
    activities: events.results as EventRow[],
    enrollments,
    notifications: enrollments.filter((r) => r.skipped).map(skipMarker),
    saved: saved.results[0] as Saved | undefined,
    now: clock(),
  };
  const rows = extra.map(({ results }) => {
    if (!results.every(isObject)) throw new Error();
    return results;
  });
  return { state, rows };
}

function difference(state: State, plan: Plan) {
  const before = new Map(state.enrollments.map((r) => [r.id, r.status]));
  const changes = plan.snapshot.enrollments.filter(
    (r) => before.get(r.id) !== r.status,
  );
  const notices = plan.snapshot.notifications
    .slice(state.notifications.length)
    .filter((n) => !n.userId.startsWith('preview:'))
    .map((n) => ({
      id: n.id.slice(n.type.length + 1),
      kind: n.type,
      message: n.message,
    }));
  const activities = new Set(changes.map((r) => r.activityId));
  // 同一场既改期又补位也只增加一次版本。原样确认同样有独立可查的回执。
  if (plan.management) activities.add(plan.management.event.id);
  return JSON.stringify({
    insert: changes
      .filter((r) => !before.has(r.id))
      .map(({ id, activityId, status, queueNo }) => ({
        id,
        activityId,
        status,
        queueNo,
      })),
    update: changes
      .filter((r) => before.has(r.id))
      .map(({ id, status }) => ({ id, status })),
    activities: [...activities],
    ...plan.management,
    epoch: state.revision,
    notices,
    result: plan.result,
    hash: plan.hash,
  });
}

// 版本比较与触发器在同一条写语句内。创建、上传和报名共用全局编号。
// 仅内部清退可以不带用户。任何实际用户写操作均用真实时间重验会话与账号版本。
function commitSql(management: boolean) {
  // 表名来自服务端固定分支，不采用用户输入。管理写入还会在触发器里重验归属及版本。
  const target = management ? 'organizer_commits' : 'enrollment_commits';
  return `INSERT INTO ${target}(ticket,plan,actor,stamp)
  SELECT ?,?,?,? FROM enrollment_epoch WHERE revision=?
  AND NOT EXISTS(SELECT 1 FROM activity_requests WHERE request_id=?)
  AND (? IS NULL OR EXISTS(${sessionSql}))`;
}
async function commit(
  db: D1Database,
  state: State,
  viewer: Viewer,
  plan: Plan,
) {
  const ticket = crypto.randomUUID();
  const key = plan.result?.requestId ?? null;
  const actor = viewer?.account.id ?? null;
  if (Boolean(key) !== Boolean(actor)) throw new Error();
  const write = db
    .prepare(commitSql(Boolean(plan.management)))
    .bind(
      ticket,
      difference(state, plan),
      actor,
      state.now,
      state.revision,
      key,
      key,
      viewer?.hash ?? null,
      actor,
      authNow(),
    );
  const [, after] = await db.batch<{ last_commit: string }>([
    write,
    db.prepare('SELECT last_commit FROM enrollment_epoch'),
  ]);
  return after.results[0].last_commit === ticket;
}

function success(plan: Plan) {
  const created = !plan.management && plan.result?.operation !== 'withdraw';
  return authJson(plan.result, undefined, created ? 201 : 200);
}

export async function withCurrentState(
  db: D1Database,
  viewer: Viewer,
  key: string | null,
  decide: (state: State, rows: Record<string, unknown>[][]) => Response | Plan,
  clock: () => number = Date.now,
  manageWrite = false,
  reads: D1PreparedStatement[] = [],
): Promise<Response> {
  // 过期处理在任何资格判断之前，清退本身是原子操作。争用后重新读、重新算，
  // 包括重查原回执。仅测试依赖能注入业务时钟，请求参数不能改变时间。
  for (let attempt = 0; attempt < 8; attempt++) {
    const { state, rows } = await load(db, viewer, key, clock, reads);
    // 编辑和取消把原截止、变更后的新截止及跨场递补放在一次提交内。
    const swept = manageWrite ? state : sweepExpiredWaitlists(state, state.now);
    if (swept !== state) {
      await commit(db, state, null, { snapshot: swept });
      continue;
    }
    const plan = decide(state, rows);
    if (plan instanceof Response) return plan;
    if (await commit(db, state, viewer, plan)) return success(plan);
  }
  throw new Error();
}
