import { invalid } from '../functions/_shared/authHttp';
import { digest, randomHex } from '../functions/_shared/password';
import { normalizeCreation } from '../src/types/activityCreation';
import { WAITLIST_CUTOFF_MS } from '../src/domain/queue';
import { isLesson } from './state';
import {
  assistants,
  exampleIds,
  exampleStatements,
  resetExampleReads,
} from './examples';

export const people = [
  { id: 'liu', username: 'demo_liu', nickname: '柳一帆' },
  { id: 'xu', username: 'demo_xu', nickname: '徐楠' },
  { id: 'li', username: 'demo_li', nickname: '李本灏' },
  { id: 'host', username: 'demo_host', nickname: '阿澄' },
  { id: 'xiaoman', username: 'demo_xiaoman', nickname: '小满' },
  { id: 'ahe', username: 'demo_ahe', nickname: '阿禾' },
] as const;

export const BALL = 'demo-ball';
const minute = 60_000;
const day = 1440 * minute;

const events = [
  {
    id: BALL,
    owner: 'host',
    title: '荔园投篮挑战',
    category: 'sports',
    location: '西区篮球场',
    description:
      '从罚球线开始，每人两轮，每轮投五球。球场边的白板记录成绩，第一次来可以先跟着队长热身。篮球由社团准备，请穿运动鞋。',
    duration: 60,
    capacity: 1,
    enrolled: 1,
    waiting: 1,
  },
  {
    id: 'demo-lake',
    owner: 'xu',
    title: '文山湖观鸟与栖息地记录',
    category: 'volunteer',
    location: '图书馆南门',
    description:
      '集合后沿文山湖东岸慢走，记录水鸟出现的位置和时间。现场有图鉴与望远镜可以借用。请保持距离，不投喂，不靠近鸟巢。',
    duration: 75,
    capacity: 4,
    enrolled: 3,
    waiting: 0,
  },
  {
    id: 'demo-guitar',
    owner: 'li',
    title: '木吉他开放排练',
    category: 'club',
    location: '创新工坊 203',
    description:
      '一起试听排练室里的两把木吉他，再分组练习四拍扫弦。欢迎带自己的琴来，也可以在现场借琴，两人共用一把。',
    duration: 90,
    capacity: 3,
    enrolled: 3,
    waiting: 1,
  },
  {
    id: 'demo-web',
    owner: 'liu',
    title: '用浏览器读懂一次网络请求',
    category: 'tech',
    location: '实验楼 302',
    description:
      '带上电脑，打开浏览器的网络面板。我们会从一次活动报名出发，找出请求参数、响应状态与刷新后仍能看到的记录。',
    duration: 60,
    capacity: 6,
    enrolled: 4,
    waiting: 0,
  },
  {
    id: 'demo-library',
    owner: 'li',
    title: '图书馆旧书整理小队',
    category: 'volunteer',
    location: '图书馆一楼服务台',
    description:
      '和馆员一起为捐赠书分类、核对书目、补贴编号。两人一组完成一个书架，开始前会示范如何查找索书号。',
    duration: 90,
    capacity: 5,
    enrolled: 2,
    waiting: 0,
  },
  {
    id: 'demo-talk',
    owner: 'xu',
    title: '校园讲坛：把采访写成故事',
    category: 'lecture',
    location: '主教学楼 101',
    description:
      '从一份校园采访笔记里挑出有用的细节，试写一段人物开场。也可以带上自己的稿子，和校报编辑一起修改。',
    duration: 75,
    capacity: 12,
    enrolled: 10,
    waiting: 0,
  },
  {
    id: 'demo-class',
    owner: 'host',
    title: '投篮体验课',
    category: 'sports',
    location: '东区篮球场 1 号场',
    description:
      '从站姿和握球开始，练习近距离投篮和罚球。现场提供篮球，欢迎零基础同学参加，请穿运动鞋并自备饮用水。',
    duration: 60,
    capacity: 1,
    enrolled: 0,
    waiting: 0,
  },
] as const;
export const seedIds: string[] = events.map((e) => e.id);

export function canSetDemoRoster(organizerId: string | null | undefined) {
  return people.some((p) => p.id === organizerId);
}

async function assertDemo(db: D1Database, now: number) {
  const marker = await db
    .prepare('SELECT marker FROM demo_control WHERE id=1')
    .first<string>('marker');
  if (marker !== 'liyuan-demo-only-v1')
    throw new Error('未确认演示库，已停止操作。');
  if (!Number.isSafeInteger(now) || now < day || now > 8.64e15 - 4 * day)
    throw new Error('演示时间无效。');
}

type Account = { id: string; username: string; nickname: string };

function insertUsers(
  db: D1Database,
  accounts: readonly Account[],
  now: number,
) {
  // 演示身份只通过演示站的受控切换入口使用。独立随机盐与随机校验值不对应任何已发放密码。
  const data = accounts.map((a) => ({
    ...a,
    record:
      'v2:scrypt:16384:8:5:33554432:' + randomHex(16) + ':' + randomHex(32),
  }));
  return db
    .prepare(
      `INSERT INTO users(id,username,nickname,password_record,created_at)
    SELECT value->>'$.id',value->>'$.username',value->>'$.nickname',value->>'$.record',?
    FROM json_each(?) WHERE true ON CONFLICT(id) DO NOTHING`,
    )
    .bind(now - day, JSON.stringify(data));
}

function guest(prefix: string, i: number): Account {
  // 各场的补位账号独立，改动甲场人数不会占用乙场同学的时间。
  const names = [
    '思齐',
    '一宁',
    '云帆',
    '舒桐',
    '明远',
    '小雨',
    '可欣',
    '乐然',
    '予安',
    '沐阳',
    '子墨',
    '阿元',
  ];
  const id = prefix + '_' + i;
  return {
    id,
    username: prefix.startsWith('guest_') ? 'demo_' + id : id,
    nickname: names[i] || '同学' + String(i + 1).padStart(2, '0'),
  };
}

type RosterEvent = {
  id: string;
  owner: string;
  title: string;
  location: string;
};

export function demoCandidates(
  title: string,
  location: string,
  organizerId: string,
  busy: Set<string>,
): string[] {
  const lesson =
    title === '投篮体验课' &&
    /^东区篮球场[12]号场$/.test(location.replace(/\s/g, ''));
  const [first, next, ...others] = lesson
    ? ['li', 'xu', 'xiaoman', 'ahe', 'liu', 'host']
    : ['xiaoman', 'ahe', 'li', 'xu', 'liu', 'host'];
  const available = (id: string) => id !== organizerId && !busy.has(id);
  const spares = others.filter(available);
  // 单人撞期只替换该位置，保留另一人的正式或候补身份。
  const pair = [first, next].map((id) => (available(id) ? id : spares.shift()));
  return [...pair, ...spares].filter((id): id is string => !!id);
}

async function rosterStatements(
  db: D1Database,
  event: RosterEvent,
  now: number,
  rev: number,
  enrolled: number,
  waiting: number,
  occupied: Set<string> = new Set(),
) {
  if (!enrolled && !waiting) return [];
  const { id } = event;
  const index = seedIds.indexOf(id);
  // 预置场沿用原账号，自建场使用稳定前缀，连同序号最多 20 个字符。
  const prefix =
    index < 0 ? 'dg_' + (await digest(id)).slice(0, 14) : 'guest_' + index;
  const [first, next] = demoCandidates(
    event.title,
    event.location,
    event.owner,
    occupied,
  );
  const guests: Account[] = [];
  const accounts = Array.from({ length: enrolled + waiting }, (_, i) => {
    if (i === 0 && first) return { id: first };
    if (i === (waiting ? enrolled : 1) && next) return { id: next };
    const extra = guest(prefix, guests.length);
    guests.push(extra);
    return extra;
  });

  // 用原有触发器同步生成报名、请求回执、队号与活动版本，切到此人后可正常退出。
  const plans = await Promise.all(
    accounts.map(async ({ id: actor }, i) => {
      const position = i < enrolled ? null : i - enrolled + 1;
      const requestId = crypto.randomUUID();
      const operation = position ? 'waitlist' : 'enroll';
      const status = position ? 'waitlisted' : 'enrolled';
      const enrollmentId = crypto.randomUUID();
      const expectedRev = rev + i;
      const hash = await digest(
        JSON.stringify({ requestId, expectedRev, operation }),
      );
      return {
        actor,
        ticket: crypto.randomUUID(),
        plan: {
          hash,
          result: {
            activityId: id,
            requestId,
            operation,
            rev: expectedRev + 1,
            enrollmentId,
            status,
            position,
          },
          insert: [
            { id: enrollmentId, activityId: id, status, queueNo: position },
          ],
          update: [],
          notices: [],
          activities: [id],
        },
      };
    }),
  );
  const joins = db
    .prepare(
      `INSERT INTO enrollment_commits(ticket,plan,actor,stamp)
    SELECT value->>'$.ticket',value->>'$.plan',value->>'$.actor',? + key
    FROM json_each(?) ORDER BY key`,
    )
    .bind(now - accounts.length, JSON.stringify(plans));
  return guests.length ? [insertUsers(db, guests, now), joins] : [joins];
}

// 仅清理演示业务数据。demo_control 等控制表不参与重置，也不覆盖迁移或全库版本计数。
export async function resetDemo(db: D1Database, now: number): Promise<void> {
  await assertDemo(db, now);
  const clear = [
    'activity_checkins',
    'enrollment_notifications',
    'bookmarks',
    'activity_comments',
    'activity_covers',
    'enrollments',
    'enrollment_results',
    'activity_requests',
    'activities',
    'sessions',
    'auth_limits',
    'users',
  ];
  const batch = clear.map((table) => db.prepare('DELETE FROM ' + table));
  batch.push(insertUsers(db, [...people, ...assistants], now));
  const tomorrow =
    Math.floor((now + 8 * 60 * minute) / day) * day + day - 8 * 60 * minute;
  // 留出隔夜准备时间。体验课与旧书整理重叠半小时，便于展示日程冲突。
  const morning = tomorrow + day;
  const starts = {
    [BALL]: morning + 840 * minute,
    'demo-lake': morning + day + 570 * minute,
    'demo-guitar': morning + day + 900 * minute,
    'demo-web': morning + day + 1140 * minute,
    'demo-library': morning + 630 * minute,
    'demo-talk': morning + 960 * minute,
    'demo-class': morning + 600 * minute,
  };
  for (const event of events) {
    const {
      id,
      owner,
      title,
      category,
      description,
      location,
      capacity,
      duration,
      enrolled,
      waiting,
    } = event;
    const startTime = starts[id],
      endTime = startTime + duration * minute;
    const form = normalizeCreation({
      requestId: crypto.randomUUID(),
      title,
      category,
      description,
      location,
      startTime,
      endTime,
      capacity,
      waitlistLimit: id === 'demo-class' ? 2 : 3,
      checkInEnabled: true,
    });
    if (!form) throw new Error('演示活动内容无效。');
    const { requestId, ...content } = form;
    batch.push(
      db
        .prepare(
          `INSERT INTO activities(id,title,category,description,location,start_time,end_time,
        capacity,waitlist_limit,check_in_enabled,organizer_id,created_at,create_request_id,create_hash)
      VALUES(?,?,?,?,?,?,?,?,?,1,?,?,?,?)`,
        )
        .bind(
          id,
          title,
          category,
          description,
          location,
          startTime,
          endTime,
          capacity,
          form.waitlistLimit,
          owner,
          now - 60 * minute,
          requestId,
          await digest(JSON.stringify(content)),
        ),
    );
    batch.push(
      ...(await rosterStatements(db, event, now, 1, enrolled, waiting)),
    );
  }
  const question = crypto.randomUUID();
  batch.push(
    db
      .prepare(
        `INSERT INTO bookmarks(user_id,activity_id,created_at) VALUES('liu','demo-web',?),('li','demo-lake',?)`,
      )
      .bind(now - minute, now - minute),
    db
      .prepare(
        `INSERT INTO activity_comments(id,activity_id,user_id,nickname,is_organizer,content,created_at,parent_id)
      VALUES(?,?,'xiaoman','小满',0,'请问到哪个篮架集合？',?,NULL),
            (?,?,'host','阿澄',1,'从西区球场入口进来，左手边第一个篮架。',?,?)`,
      )
      .bind(
        question,
        BALL,
        now - 30_000,
        crypto.randomUUID(),
        BALL,
        now - 10_000,
        question,
      ),
  );
  batch.push(...(await exampleStatements(db, now)));
  await db.batch(batch);
}

// 已上线的演示库仅增补，不对任何已有报名、用户或通知做清库操作。
export async function addExamples(db: D1Database, now: number) {
  await assertDemo(db, now);
  const existing = await db
    .prepare(
      'SELECT count(*) n FROM activities WHERE id IN (SELECT value FROM json_each(?))',
    )
    .bind(JSON.stringify(exampleIds))
    .first<number>('n');
  if (existing === exampleIds.length) return;
  if (existing !== 0) invalid('样例场次不完整，请先核对演示库。');
  const occupied = await db
    .prepare(
      `SELECT DISTINCT start_time,end_time FROM enrollments e JOIN activities a ON a.id=e.activity_id
    WHERE a.status='open' AND e.status='enrolled' AND e.account_id IN (SELECT value FROM json_each(?)) AND end_time>?`,
    )
    .bind(JSON.stringify(people.map((p) => p.id)), now)
    .all<{ start_time: number; end_time: number }>();
  const today = Math.floor((now + 480 * minute) / day) * day - 480 * minute;
  const freeDay = Array.from(
    { length: 14 },
    (_, i) => today + (4 + i) * day,
  ).find(
    (t) =>
      !occupied.results.some(
        (a) =>
          a.start_time < t + 1050 * minute && a.end_time > t + 840 * minute,
      ),
  );
  if (!freeDay) invalid('暂时没有适合安排演示的时段。');
  await db.batch([
    insertUsers(db, assistants, now),
    ...(await exampleStatements(db, now, freeDay)),
  ]);
}

export async function restoreExamples(
  db: D1Database,
  now: number,
  id: unknown,
) {
  await assertDemo(db, now);
  if (typeof id !== 'string' || !canSetDemoRoster(id))
    invalid('请选择演示用户。');
  await resetExampleReads(db, now, id).run();
}

export async function setDemoRoster(
  db: D1Database,
  id: string,
  now: number,
  capacity: number,
  enrolled: number,
  waiting: number,
  waitLimit: number,
  lesson = false,
): Promise<void> {
  await assertDemo(db, now);
  if (exampleIds.includes(id))
    invalid('这是通知演示专用场次，请选择投篮体验课调整名单。');
  if (
    ![capacity, enrolled, waiting, waitLimit].every(Number.isSafeInteger) ||
    capacity < 1 ||
    capacity > 50 ||
    enrolled < 0 ||
    enrolled > 50 ||
    enrolled > capacity ||
    waiting < 0 ||
    waitLimit < 1 ||
    waitLimit > 5 ||
    waiting > waitLimit ||
    (waiting > 0 && enrolled !== capacity)
  )
    throw new Error('请核对报名与候补人数。只有满员后才能预置候补。');

  const event = await db
    .prepare(
      `SELECT id,organizer_id owner,title,location,rev,start_time,end_time,
      (SELECT revision FROM enrollment_epoch WHERE singleton=1) epoch FROM activities
    WHERE id=? AND ((status='open' AND start_time>?) OR ?=1)`,
    )
    .bind(id, now, Number(lesson))
    .first<
      RosterEvent & {
        rev: number;
        start_time: number;
        end_time: number;
        epoch: number;
      }
    >();
  if (!event || !canSetDemoRoster(event.owner))
    invalid('只能调整演示身份发起、尚未开场且未取消的活动。');
  if (lesson) {
    if (
      !isLesson(id) ||
      event.owner !== 'host' ||
      event.title !== '投篮体验课' ||
      capacity !== 1 ||
      waitLimit !== 2 ||
      waiting > 1
    )
      invalid('只能重新准备专用投篮体验课。');
    event.location = '东区篮球场 1 号场';
    if (now + 2 * 60 * minute >= event.start_time) {
      event.start_time =
        Math.floor((now + 480 * minute) / day) * day + 2 * day + 120 * minute;
      event.end_time = event.start_time + 60 * minute;
    }
  }
  if (waiting && now >= event.start_time - WAITLIST_CUTOFF_MS)
    invalid('开场前 60 分钟起不再接受候补。');
  const busy = await db
    .prepare(
      `SELECT DISTINCT account_id FROM enrollments e JOIN activities a ON e.activity_id=a.id
    WHERE e.account_id IN (SELECT value FROM json_each(?)) AND a.id<>? AND e.status='enrolled' AND a.status='open'
    AND a.start_time<? AND a.end_time>?`,
    )
    .bind(
      JSON.stringify(people.map((p) => p.id)),
      id,
      event.end_time,
      event.start_time,
    )
    .all<{ account_id: string }>();
  const joins = await rosterStatements(
    db,
    event,
    now,
    event.rev + 1,
    enrolled,
    waiting,
    new Set(busy.results.map((a) => a.account_id)),
  );
  if (
    lesson &&
    demoCandidates(
      event.title,
      event.location,
      event.owner,
      new Set(busy.results.map((a) => a.account_id)),
    )
      .slice(0, 2)
      .join() !== 'li,xu'
  )
    invalid('李本灏或徐楠有日程冲突。请先退出冲突的活动，再开始。');

  // 操作只针对该场。保留活动设置、发布回执、编辑记录、封面、收藏及评论。
  const prior = `activity_id=? AND operation IN ('enroll','waitlist','withdraw')`;
  await db.batch([
    // 报名或活动在核对后发生变化时，让 NOT NULL 约束中止整批操作，避免跨场撞期。
    db
      .prepare(
        `UPDATE activities SET capacity=CASE WHEN rev=? AND organizer_id=? AND ((status='open' AND start_time>?) OR ?=1)
      AND (SELECT revision FROM enrollment_epoch WHERE singleton=1)=? THEN ? END,
      waitlist_limit=?,checkin_code=NULL,checkin_code_updated_at=NULL,rev=rev+1 WHERE id=?`,
      )
      .bind(
        event.rev,
        event.owner,
        now,
        Number(lesson),
        event.epoch,
        capacity,
        waitLimit,
        id,
      ),
    db.prepare('DELETE FROM activity_checkins WHERE activity_id=?').bind(id),
    // 仅受控的体验课可以重新开场，其他场次仍按正常的取消规则运行。
    ...(lesson
      ? [
          db
            .prepare(
              `UPDATE activities SET status='open',cancel_reason=NULL,cancelled_at=NULL,
       location=?,start_time=?,end_time=? WHERE id=? AND organizer_id='host'`,
            )
            .bind(event.location, event.start_time, event.end_time, id),
        ]
      : []),
    db
      .prepare('DELETE FROM enrollment_notifications WHERE activity_id=?')
      .bind(id),
    db.prepare('DELETE FROM enrollments WHERE activity_id=?').bind(id),
    db
      .prepare(
        `DELETE FROM enrollment_results WHERE request_id IN (SELECT request_id FROM activity_requests WHERE ${prior})`,
      )
      .bind(id),
    db.prepare('DELETE FROM activity_requests WHERE ' + prior).bind(id),
    ...joins,
  ]);
}
