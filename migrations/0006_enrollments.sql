-- 0001 没有建立时间或真实账号外键。保留原编号、显示用 user_id 和历史，
-- 按迁移当时的 rowid 固化旧队列，同名的真实账号也不能认领预览报名。
ALTER TABLE enrollments RENAME TO preview_enrollments;
CREATE TABLE enrollments (
  id TEXT PRIMARY KEY NOT NULL,
  activity_id TEXT NOT NULL REFERENCES activities(id),
  user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN
    ('enrolled','waitlisted','withdrawn','waitlist_expired','cancelled_by_activity')),
  account_id TEXT REFERENCES users(id),
  join_request_id TEXT UNIQUE REFERENCES activity_requests(request_id),
  queue_no INTEGER CHECK(queue_no > 0),
  created_at INTEGER,
  updated_at INTEGER,
  CHECK(status <> 'waitlisted' OR queue_no IS NOT NULL),
  CHECK((account_id IS NULL AND join_request_id IS NULL) OR
    (account_id IS NOT NULL AND account_id=user_id AND join_request_id IS NOT NULL))
);
INSERT INTO enrollments(id,activity_id,user_id,status,queue_no)
SELECT id,activity_id,user_id,status,
  CASE WHEN status='waitlisted' THEN
    ROW_NUMBER() OVER (PARTITION BY activity_id,status ORDER BY rowid) END
FROM preview_enrollments ORDER BY rowid;
DROP TABLE preview_enrollments;
CREATE UNIQUE INDEX active_enrollment ON enrollments(activity_id,account_id)
  WHERE status IN ('enrolled','waitlisted') AND account_id IS NOT NULL;
CREATE UNIQUE INDEX active_preview ON enrollments(activity_id,user_id)
  WHERE status IN ('enrolled','waitlisted') AND account_id IS NULL;
CREATE UNIQUE INDEX queue_history ON enrollments(activity_id,queue_no);
CREATE INDEX enrollment_counts ON enrollments(activity_id,status);

CREATE TABLE enrollment_results (
  request_id TEXT PRIMARY KEY NOT NULL REFERENCES activity_requests(request_id),
  result TEXT NOT NULL CHECK(json_valid(result))
);
CREATE TABLE enrollment_notifications (
  enrollment_id TEXT NOT NULL REFERENCES enrollments(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  activity_id TEXT NOT NULL REFERENCES activities(id),
  kind TEXT NOT NULL CHECK(kind IN
    ('waitlist_promoted','waitlist_expired_1h','waitlist_skipped_conflict')),
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(enrollment_id,kind)
);

-- 同一版本覆盖所有场次和正式时段。活动与报名任一变化都让旧计算失效。
CREATE TABLE enrollment_epoch (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  revision INTEGER NOT NULL,
  last_commit TEXT
);
INSERT INTO enrollment_epoch VALUES(1,0,NULL);
CREATE TRIGGER activities_insert_epoch AFTER INSERT ON activities
BEGIN
  UPDATE enrollment_epoch SET revision=revision+1;
END;
CREATE TRIGGER activities_update_epoch AFTER UPDATE ON activities
BEGIN
  UPDATE enrollment_epoch SET revision=revision+1;
END;
CREATE TRIGGER activities_delete_epoch AFTER DELETE ON activities
BEGIN
  UPDATE enrollment_epoch SET revision=revision+1;
END;
CREATE TRIGGER enrollments_insert_epoch AFTER INSERT ON enrollments
BEGIN
  UPDATE enrollment_epoch SET revision=revision+1;
END;
CREATE TRIGGER enrollments_update_epoch AFTER UPDATE ON enrollments
BEGIN
  UPDATE enrollment_epoch SET revision=revision+1;
END;
CREATE TRIGGER enrollments_delete_epoch AFTER DELETE ON enrollments
BEGIN
  UPDATE enrollment_epoch SET revision=revision+1;
END;

-- Functions 在 INSERT SELECT 中核对版本和会话。只接受服务端按快照生成的差异。
-- 同一语句提交回执、报名、递补、通知与场次版本。逐步核对行数，静默跳过也回滚。
CREATE VIEW enrollment_commits AS
  SELECT NULL AS ticket, NULL AS plan, NULL AS actor, NULL AS stamp;
CREATE TRIGGER commit_enrollment INSTEAD OF INSERT ON enrollment_commits
BEGIN
  INSERT INTO activity_requests(request_id,actor_id,operation,target,content_hash,
    activity_id,result_rev,check_in_enabled,created_at)
  SELECT json_extract(NEW.plan,'$.result.requestId'), NEW.actor,
    json_extract(NEW.plan,'$.result.operation'),id,json_extract(NEW.plan,'$.hash'),
    id,rev+1,check_in_enabled,NEW.stamp
  FROM activities WHERE id=json_extract(NEW.plan,'$.result.activityId');
  SELECT RAISE(ABORT,'request_missing') WHERE changes()<>(NEW.actor IS NOT NULL);

  INSERT INTO enrollment_results(request_id,result)
  SELECT json_extract(NEW.plan,'$.result.requestId'),json_extract(NEW.plan,'$.result')
  WHERE NEW.actor IS NOT NULL;
  SELECT RAISE(ABORT,'result_missing') WHERE changes()<>(NEW.actor IS NOT NULL);

  INSERT INTO enrollments(id,activity_id,user_id,status,account_id,join_request_id,
    queue_no,created_at,updated_at)
  SELECT json_extract(value,'$.id'),json_extract(value,'$.activityId'),NEW.actor,
    json_extract(value,'$.status'),NEW.actor,json_extract(NEW.plan,'$.result.requestId'),
    json_extract(value,'$.queueNo'),NEW.stamp,NEW.stamp
  FROM json_each(NEW.plan,'$.insert');
  SELECT RAISE(ABORT,'insert_missing') WHERE changes()<>json_array_length(NEW.plan,'$.insert');

  UPDATE enrollments SET status=json_extract(change.value,'$.status'),updated_at=NEW.stamp
  FROM json_each(NEW.plan,'$.update') AS change
  WHERE enrollments.id=json_extract(change.value,'$.id') AND status IN ('enrolled','waitlisted');
  SELECT RAISE(ABORT,'update_missing') WHERE changes()<>json_array_length(NEW.plan,'$.update');

  INSERT INTO enrollment_notifications(enrollment_id,user_id,activity_id,kind,message,created_at)
  SELECT e.id,e.account_id,e.activity_id,json_extract(n.value,'$.kind'),
    json_extract(n.value,'$.message'),NEW.stamp FROM json_each(NEW.plan,'$.notices') n
  JOIN enrollments e ON e.id=json_extract(n.value,'$.id');
  SELECT RAISE(ABORT,'notice_missing') WHERE changes()<>json_array_length(NEW.plan,'$.notices');

  UPDATE activities SET rev=rev+1 WHERE id IN (SELECT value FROM json_each(NEW.plan,'$.activities'));
  SELECT RAISE(ABORT,'version_missing') WHERE changes()<>json_array_length(NEW.plan,'$.activities');
  UPDATE enrollment_epoch SET last_commit=NEW.ticket WHERE singleton=1;
  SELECT RAISE(ABORT,'commit_missing') WHERE changes()<>1;
END;
