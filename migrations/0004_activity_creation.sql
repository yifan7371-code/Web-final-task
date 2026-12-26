-- 旧活动没有真实发起人和创建时间。NULL 表示历史场次，不能通过后续写入认领。
-- 0001 已有 rev，0002 已为旧行填入 check_in_enabled=0，沿用原字段。
ALTER TABLE activities ADD COLUMN organizer_id TEXT REFERENCES users(id);
ALTER TABLE activities ADD COLUMN created_at INTEGER;
ALTER TABLE activities ADD COLUMN status TEXT NOT NULL DEFAULT 'open'
  CHECK(status IN ('open', 'cancelled'));
ALTER TABLE activities ADD COLUMN create_request_id TEXT;
ALTER TABLE activities ADD COLUMN create_hash TEXT;
CREATE UNIQUE INDEX activity_create_key ON activities(create_request_id);
CREATE INDEX hosted_activities ON activities(organizer_id, created_at DESC, id);

-- 同一编号不能换用户、操作或目标。保留成功时的版本与选项，不依赖活动后续编辑。
CREATE TABLE activity_requests (
  request_id TEXT PRIMARY KEY NOT NULL,
  actor_id TEXT NOT NULL REFERENCES users(id),
  operation TEXT NOT NULL,
  target TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  activity_id TEXT NOT NULL REFERENCES activities(id),
  result_rev INTEGER NOT NULL CHECK(result_rev > 0),
  check_in_enabled INTEGER NOT NULL CHECK(check_in_enabled IN (0, 1)),
  created_at INTEGER NOT NULL
);
CREATE INDEX activity_request_owner ON activity_requests(actor_id, created_at);

CREATE TRIGGER activity_origin_fixed
BEFORE UPDATE OF organizer_id, created_at, check_in_enabled, create_request_id, create_hash ON activities
WHEN NEW.organizer_id IS NOT OLD.organizer_id OR NEW.created_at IS NOT OLD.created_at
  OR NEW.check_in_enabled IS NOT OLD.check_in_enabled
  OR NEW.create_request_id IS NOT OLD.create_request_id OR NEW.create_hash IS NOT OLD.create_hash
BEGIN
  SELECT RAISE(ABORT, 'activity_origin_fixed');
END;

-- 用同一条 INSERT 触发回执写入。任一约束失败都回滚活动，静默跳过写入也视为失败。
CREATE TRIGGER record_activity_creation AFTER INSERT ON activities
WHEN NEW.organizer_id IS NOT NULL
BEGIN
  INSERT INTO activity_requests(request_id, actor_id, operation, target, content_hash,
    activity_id, result_rev, check_in_enabled, created_at)
  VALUES(NEW.create_request_id, NEW.organizer_id, 'create', 'activities', NEW.create_hash,
    NEW.id, NEW.rev, NEW.check_in_enabled, NEW.created_at);
  SELECT RAISE(ABORT, 'creation_receipt_missing') WHERE NOT EXISTS (
    SELECT 1 FROM activity_requests WHERE request_id=NEW.create_request_id
      AND actor_id=NEW.organizer_id AND activity_id=NEW.id
  );
END;
