import { digest } from '../functions/_shared/password';
import { manageEvent } from '../functions/_shared/organizerRules';
import type {
  State,
  EventRow,
  Plan,
} from '../functions/_shared/enrollmentStore';
import {
  enrollOrWaitlist,
  sweepExpiredWaitlists,
} from '../src/domain/enrollment';
import { normalizeCreation } from '../src/types/activityCreation';
import { managementCommand } from '../src/types/organizer';
import type { ActivityCategory } from '../src/types';

const minute = 60_000,
  day = 1440 * minute;
const groups = [
  { key: 'a', owner: 'host', members: ['liu', 'xu', 'li'] },
  { key: 'b', owner: 'liu', members: ['host', 'xiaoman', 'ahe'] },
];
// 两个补位账号只用于构造名额变化，不能从演示工具切换。
export const assistants = [
  { id: 'sample_lin', username: 'demo_sample_lin', nickname: '小林' },
  { id: 'sample_chen', username: 'demo_sample_chen', nickname: '小陈' },
];
const scenes = ['morning', 'reserve', 'workshop', 'cancel', 'deadline'];
export const exampleIds = groups.flatMap((g) =>
  scenes.map((s) => 'sample-' + g.key + '-' + s),
);
const entry = (activity: string, actor: string) => activity + '-' + actor;

// 只更新原始样例的已读时间。后续用户产生的改期、取消和其他场次通知均不动。
export function resetExampleReads(db: D1Database, now: number, actor?: string) {
  const members = groups.flatMap((g) =>
    g.members.filter((u) => !actor || actor === u),
  );
  const ids = members.flatMap((u) => exampleIds.map((a) => entry(a, u)));
  return db
    .prepare(
      `UPDATE enrollment_notifications SET read_at=
    CASE WHEN kind IN ('activity_cancelled','waitlist_expired_1h')
    THEN MAX(created_at,?) ELSE NULL END
    WHERE enrollment_id IN (SELECT value FROM json_each(?))
    AND ((kind='activity_changed' AND event_key=activity_id||'-move')
    OR (kind='waitlist_promoted' AND activity_id LIKE 'sample-%-morning')
    OR (kind='activity_cancelled' AND activity_id LIKE 'sample-%-cancel')
    OR (kind='waitlist_skipped_conflict' AND activity_id LIKE 'sample-%-reserve')
    OR (kind='waitlist_expired_1h' AND activity_id LIKE 'sample-%-deadline'))`,
    )
    .bind(now - minute, JSON.stringify(ids));
}

// 用与线上一致的报名、扩容、改场、取消、截止规则生成一段历史。
// 先在内存中计算每次操作，再把变更、回执和通知交给原 D1 触发器一次提交。
export async function exampleStatements(
  db: D1Database,
  now: number,
  freeDay?: number,
) {
  const today = Math.floor((now + 480 * minute) / day) * day - 480 * minute;
  const morning = now >= today + 600 * minute ? today : today - day;
  const future = freeDay ?? today + 4 * day;
  const batch: D1PreparedStatement[] = [];
  for (const group of groups) {
    const { members, owner } = group;
    const first = group.key === 'a';
    const state: State = {
      activities: [],
      enrollments: [],
      notifications: [],
      revision: 0,
      now,
    };
    const idFor = (key: string) => 'sample-' + group.key + '-' + key;
    async function create(
      key: string,
      title: string,
      location: string,
      category: ActivityCategory,
      description: string,
      startTime: number,
      capacity: number,
      actors: string[],
      when: number,
    ) {
      const id = idFor(key);
      const input = normalizeCreation({
        requestId: crypto.randomUUID(),
        title,
        location,
        category,
        description,
        startTime,
        endTime: startTime + 60 * minute,
        capacity,
        waitlistLimit: 5,
        checkInEnabled: true,
      });
      if (!input) throw new Error('无效的演示场次 ' + id);
      const { requestId, checkInEnabled, ...fields } = input;
      const event: EventRow = {
        ...fields,
        id,
        rev: 1,
        organizerId: owner,
        organizerName: '',
        coverUrl: '',
        coverAlt: '',
        coverVersion: 0,
        status: 'open',
        createdAt: when - 60 * minute,
        lastNo: 0,
        checkInEnabled: Number(checkInEnabled),
      };
      state.activities.push(event);
      batch.push(
        db
          .prepare(
            `INSERT INTO activities(id,title,category,description,location,start_time,end_time,
        capacity,waitlist_limit,check_in_enabled,organizer_id,created_at,create_request_id,create_hash)
        VALUES(?,?,?,?,?,?,?,?,5,1,?,?,?,?)`,
          )
          .bind(
            id,
            title,
            category,
            description,
            location,
            startTime,
            event.endTime,
            capacity,
            owner,
            event.createdAt,
            requestId,
            await digest(JSON.stringify({ ...fields, checkInEnabled })),
          ),
      );
      const joins = [];
      for (const [i, actor] of actors.entries()) {
        const stamp = when + i;
        const { result } = enrollOrWaitlist(
          state,
          id,
          { id: actor, name: '' },
          stamp,
        );
        if (!result.ok) throw new Error(id + ' ' + result.error);
        const row = {
          ...result.data,
          id: entry(id, actor),
          joinRequestId: crypto.randomUUID(),
          skipped: 0,
        };
        const { queueNo, status } = row;
        const operation = status === 'waitlisted' ? 'waitlist' : 'enroll';
        const cmd = {
          requestId: row.joinRequestId,
          expectedRev: event.rev,
          operation,
        };
        state.enrollments.push(row);
        event.rev++;
        joins.push({
          actor,
          stamp,
          ticket: crypto.randomUUID(),
          plan: {
            hash: await digest(JSON.stringify(cmd)),
            result: {
              requestId: row.joinRequestId,
              activityId: id,
              enrollmentId: row.id,
              operation,
              status,
              rev: event.rev,
              position: queueNo ?? null,
            },
            insert: [{ id: row.id, activityId: id, status, queueNo }],
            update: [],
            notices: [],
            activities: [id],
          },
        });
      }
      batch.push(
        db
          .prepare(
            `INSERT INTO enrollment_commits(ticket,plan,actor,stamp)
        SELECT value->>'$.ticket',value->>'$.plan',value->>'$.actor',value->>'$.stamp'
        FROM json_each(?) ORDER BY key`,
          )
          .bind(JSON.stringify(joins)),
      );
      return event;
    }
    async function transition(
      event: EventRow,
      at: number,
      fields?: Record<string, unknown>,
    ) {
      state.now = at;
      let plan: Plan;
      if (fields) {
        const cmd = managementCommand({
          operation: 'edit',
          expectedRev: event.rev,
          requestId: fields.location ? event.id + '-move' : crypto.randomUUID(),
          ...fields,
        });
        if (!cmd) throw new Error('无效的演示操作');
        plan = manageEvent(
          state,
          event,
          cmd,
          await digest(JSON.stringify(cmd)),
        );
      } else plan = { snapshot: sweepExpiredWaitlists(state, at) };
      const { snapshot, management, result, hash } = plan;
      const update = [];
      for (const row of snapshot.enrollments) {
        const prev = state.enrollments.find((x) => x.id === row.id)!;
        if (row.status === prev.status) continue;
        if (row.activityId !== event.id) throw new Error('演示记录跨场变更');
        update.push({ id: row.id, status: row.status });
        Object.assign(prev, row);
      }
      const notices = snapshot.notifications
        .slice(state.notifications.length)
        .map((n) => ({
          id: n.id.slice(n.type.length + 1),
          kind: n.type,
          message: n.message,
        }));
      state.notifications = snapshot.notifications;
      if (management) Object.assign(event, management.event);
      event.rev++;
      const value = {
        insert: [],
        update,
        notices,
        activities: [event.id],
        ...management,
        result,
        hash,
      };
      const table = management ? 'organizer_commits' : 'enrollment_commits';
      batch.push(
        db
          .prepare(
            `INSERT INTO ${table}(ticket,plan,actor,stamp)
        SELECT ?,json_set(?,'$.epoch',revision),?,? FROM enrollment_epoch WHERE singleton=1`,
          )
          .bind(
            crypto.randomUUID(),
            JSON.stringify(value),
            management ? owner : null,
            at,
          ),
      );
    }
    const full = ['sample_lin', ...members];
    const early = morning - day;
    const deadline = await create(
      'deadline',
      first ? '图书馆古籍装帧体验' : '文山湖黄昏自然观察',
      first ? '图书馆一楼服务台' : '文山湖东岸',
      first ? 'club' : 'volunteer',
      first
        ? '学习穿线与装订，完成一本手工小册子。材料由图书馆提供。'
        : '跟随志愿者辨认识别湖边常见的鸟类，整理当日观察手记。',
      early + (first ? 900 : 1020) * minute,
      1,
      full,
      early + 600 * minute,
    );
    await transition(deadline, deadline.startTime - 60 * minute);

    const cancelled = await create(
      'cancel',
      first ? '草坪露天电影夜' : '荔园夜跑训练',
      first ? '中心草坪' : '西区田径场',
      first ? 'club' : 'sports',
      first
        ? '放映同学们拍摄的校园短片，映后交流拍摄心得。'
        : '体育社团带领同学热身，分组完成三公里夜跑。',
      today + day + 1140 * minute,
      6,
      members,
      early + 1050 * minute,
    );
    await transition(cancelled, early + 1080 * minute, {
      operation: 'cancel',
      confirmed: true,
      reason: first
        ? '草坪排水检修，场地暂停开放。本次放映取消。'
        : '田径场照明设备检修，本次夜跑取消。',
    });

    // 先排队，再报另一场。扩容后前三位因撞期保留顺位，第 4 位实际递补。
    const afternoon = future + (first ? 840 : 960) * minute;
    const reserve = await create(
      'reserve',
      first ? '校园航拍入门' : '体育摄影实践',
      first ? '实验楼 302' : '西区篮球场',
      first ? 'tech' : 'club',
      first
        ? '从校园航拍素材中选出合适镜头，练习规划拍摄路线与构图。'
        : '观察投篮和跑动动作，练习连续对焦与快门控制。',
      afternoon,
      1,
      [...full, 'sample_chen'],
      early + 1090 * minute,
    );
    const workshop = await create(
      'workshop',
      first ? '文山湖手机摄影' : '校园急救志愿者实训',
      first ? '图书馆南门' : '主教学楼 101',
      first ? 'club' : 'volunteer',
      first
        ? '沿文山湖步道练习逆光构图和曝光补偿，集合时请带好手机。'
        : '在志愿者指导下练习呼救、胸外按压和使用训练设备。',
      afternoon + 30 * minute,
      8,
      members,
      early + 1110 * minute,
    );
    await transition(reserve, early + 1140 * minute, { capacity: 2 });

    const court = await create(
      'morning',
      first ? '荔园投篮晨练' : '羽毛球双打晨练',
      first ? '东区篮球场 1 号场' : '体育馆 3 号场',
      'sports',
      first
        ? '从近距离投篮开始，两人一组练习传球和接球投篮。场地以最新通知为准。'
        : '四人一组轮换搭档，练习发球、接发球和网前配合。',
      morning + (first ? 480 : 540) * minute,
      1,
      full,
      early + 1150 * minute,
    );
    await transition(court, early + 1170 * minute, { capacity: 4 });
    await transition(court, early + 1200 * minute, {
      location: first ? '东区篮球场 2 号场' : '体育馆 4 号场',
    });
    batch.push(
      db
        .prepare(
          `INSERT INTO activity_checkins(enrollment_id,activity_id,user_id,method,operator_id,checked_in_at)
        SELECT id,activity_id,account_id,'manual',?,? FROM enrollments
        WHERE activity_id=? AND status='enrolled'`,
        )
        .bind(owner, court.startTime + 2 * minute, court.id),
      db
        .prepare(
          `INSERT INTO bookmarks(user_id,activity_id,created_at)
        SELECT value,?,? FROM json_each(?)`,
        )
        .bind(workshop.id, early + 1100 * minute, JSON.stringify(members)),
      db
        .prepare(
          `INSERT INTO activity_comments(id,activity_id,user_id,nickname,is_organizer,content,created_at)
        SELECT ?,?,id,nickname,1,?,? FROM users WHERE id=?`,
        )
        .bind(
          crypto.randomUUID(),
          workshop.id,
          first
            ? '在图书馆南门集合，带手机即可，不需要单独准备相机。'
            : '现场有训练模型，建议穿方便活动的衣服。',
          early + 1130 * minute,
          owner,
        ),
    );
  }
  batch.push(resetExampleReads(db, now));
  return batch;
}
