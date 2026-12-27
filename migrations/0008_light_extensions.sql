-- 旧通知原位保留。0006、0007 的命名列 INSERT 继续产生未读通知。
ALTER TABLE enrollment_notifications ADD COLUMN read_at INTEGER;
CREATE INDEX notices_by_user ON enrollment_notifications(user_id, created_at DESC);
CREATE INDEX schedule_by_account ON enrollments(account_id, activity_id);

CREATE TABLE bookmarks (
  user_id TEXT NOT NULL REFERENCES users(id),
  activity_id TEXT NOT NULL REFERENCES activities(id),
  created_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, activity_id)
);

CREATE TABLE activity_comments (
  id TEXT PRIMARY KEY NOT NULL,
  activity_id TEXT NOT NULL REFERENCES activities(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  nickname TEXT NOT NULL,
  is_organizer INTEGER NOT NULL CHECK(is_organizer IN (0,1)),
  content TEXT NOT NULL CHECK(length(content) BETWEEN 1 AND 300 AND instr(content,char(0))=0),
  created_at INTEGER NOT NULL
);
CREATE INDEX comments_by_activity ON activity_comments(activity_id, created_at, id);

ALTER TABLE activities ADD COLUMN checkin_code TEXT
  CHECK(checkin_code IS NULL OR (check_in_enabled=1 AND
    checkin_code GLOB '[0-9][0-9][0-9][0-9][0-9][0-9]'));
ALTER TABLE activities ADD COLUMN checkin_code_updated_at INTEGER
  CHECK((checkin_code IS NULL)=(checkin_code_updated_at IS NULL));

-- 外键引用真实报名三元组。旧报名退出后保留记录，新报名不会继承。
CREATE UNIQUE INDEX enrollment_identity ON enrollments(id, activity_id, account_id);
CREATE TABLE activity_checkins (
  enrollment_id TEXT PRIMARY KEY NOT NULL,
  activity_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  method TEXT NOT NULL CHECK(method IN ('code','manual')),
  operator_id TEXT NOT NULL REFERENCES users(id),
  checked_in_at INTEGER NOT NULL,
  FOREIGN KEY(enrollment_id, activity_id, user_id)
    REFERENCES enrollments(id, activity_id, account_id),
  CHECK(method<>'code' OR operator_id=user_id)
);
CREATE INDEX checkins_by_activity ON activity_checkins(activity_id);

CREATE TRIGGER checkin_parties BEFORE INSERT ON activity_checkins
WHEN NOT EXISTS (
  SELECT 1 FROM activities a JOIN enrollments e ON e.activity_id=a.id
  WHERE a.id=NEW.activity_id AND e.id=NEW.enrollment_id AND e.account_id=NEW.user_id
    AND e.status='enrolled' AND a.status='open' AND a.check_in_enabled=1
    AND NEW.checked_in_at<a.end_time
    AND (NEW.method='code' OR a.organizer_id=NEW.operator_id)
)
BEGIN
  SELECT RAISE(ABORT,'invalid_checkin');
END;

-- 0007 的通知、活动更新、报名联动与回执在同一条语句中。此处拒绝会整条回滚。
CREATE TRIGGER checkin_blocks_reschedule BEFORE UPDATE OF start_time,end_time ON activities
WHEN (OLD.start_time<>NEW.start_time OR OLD.end_time<>NEW.end_time)
  AND EXISTS (SELECT 1 FROM activity_checkins c JOIN enrollments e ON e.id=c.enrollment_id
    WHERE c.activity_id=OLD.id AND e.status='enrolled')
BEGIN
  SELECT RAISE(ABORT,'active_checkin_blocks_reschedule');
END;
