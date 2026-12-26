-- 取消保留原活动及参与历史，不恢复占位。旧的退出记录未存当时身份，保持 NULL。
ALTER TABLE activities ADD COLUMN cancel_reason TEXT;
ALTER TABLE activities ADD COLUMN cancelled_at INTEGER;
ALTER TABLE enrollments ADD COLUMN ended_as TEXT CHECK(ended_as IN ('enrolled','waitlisted'));
CREATE TRIGGER remember_active_status AFTER UPDATE OF status ON enrollments
WHEN OLD.status IN ('enrolled','waitlisted') AND NEW.status NOT IN ('enrolled','waitlisted')
BEGIN
  UPDATE enrollments SET ended_as=OLD.status WHERE id=NEW.id;
  SELECT RAISE(ABORT,'history_missing') WHERE changes()<>1;
END;

-- 旧去重键限制了第二次换地点。原三类通知及取消仍每条报名每种一次，
-- 变更提醒额外按本次编辑编号区分。保留原表名，让 0006 的提交触发器继续写入。
CREATE TABLE saved_queue_notices AS SELECT * FROM enrollment_notifications;
DROP TABLE enrollment_notifications;
CREATE TABLE enrollment_notifications (
  enrollment_id TEXT NOT NULL REFERENCES enrollments(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  activity_id TEXT NOT NULL REFERENCES activities(id),
  kind TEXT NOT NULL CHECK(kind IN ('waitlist_promoted','waitlist_expired_1h',
    'waitlist_skipped_conflict','activity_changed','activity_cancelled')),
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  event_key TEXT NOT NULL DEFAULT '',
  before_event TEXT,
  after_event TEXT,
  CHECK((kind='activity_changed' AND event_key<>'' AND before_event IS NOT NULL
      AND after_event IS NOT NULL AND json_valid(before_event) AND json_valid(after_event))
    OR (kind<>'activity_changed' AND event_key='' AND before_event IS NULL AND after_event IS NULL)),
  PRIMARY KEY(enrollment_id,kind,event_key)
);
INSERT INTO enrollment_notifications(enrollment_id,user_id,activity_id,kind,message,created_at)
SELECT enrollment_id,user_id,activity_id,kind,message,created_at FROM saved_queue_notices;
DROP TABLE saved_queue_notices;
CREATE UNIQUE INDEX one_change_per_member ON enrollment_notifications(user_id,event_key)
  WHERE kind='activity_changed';

-- 同一条件写入内先取变更前的有效收件人。后面的清退、递补和跳过各有自己的通知。
CREATE VIEW organizer_commits AS SELECT * FROM enrollment_commits;
CREATE TRIGGER commit_organizer INSTEAD OF INSERT ON organizer_commits
BEGIN
  INSERT INTO enrollment_notifications(enrollment_id,user_id,activity_id,kind,message,
    created_at,event_key,before_event,after_event)
  SELECT e.id,e.account_id,e.activity_id,'activity_changed',
    '《'||json_extract(NEW.plan,'$.event.title')||'》的时间或地点有变，请查看最新安排。',
    NEW.stamp,json_extract(NEW.plan,'$.result.requestId'),
    json_object('startTime',a.start_time,'endTime',a.end_time,'location',a.location),
    json_object('startTime',json_extract(NEW.plan,'$.event.startTime'),
      'endTime',json_extract(NEW.plan,'$.event.endTime'),'location',json_extract(NEW.plan,'$.event.location'))
  FROM enrollments e JOIN activities a ON a.id=e.activity_id
  WHERE e.activity_id=json_extract(NEW.plan,'$.result.activityId')
    AND e.account_id IS NOT NULL AND (e.status='enrolled' OR
      (e.status='waitlisted' AND a.start_time-3600000>NEW.stamp))
    AND (a.start_time<>json_extract(NEW.plan,'$.event.startTime')
      OR a.end_time<>json_extract(NEW.plan,'$.event.endTime')
      OR a.location<>json_extract(NEW.plan,'$.event.location'));
  SELECT RAISE(ABORT,'change_notice_missing') WHERE changes()<>json_extract(NEW.plan,'$.recipients');

  -- 只修改白名单字段。归属、签到设置及创建信息仍受 0004 保护。
  UPDATE activities SET
    title=json_extract(NEW.plan,'$.event.title'),
    category=json_extract(NEW.plan,'$.event.category'),
    description=json_extract(NEW.plan,'$.event.description'),
    location=json_extract(NEW.plan,'$.event.location'),
    start_time=json_extract(NEW.plan,'$.event.startTime'),
    end_time=json_extract(NEW.plan,'$.event.endTime'),
    capacity=json_extract(NEW.plan,'$.event.capacity'),
    waitlist_limit=json_extract(NEW.plan,'$.event.waitlistLimit'),
    status=json_extract(NEW.plan,'$.result.status'),
    cancel_reason=json_extract(NEW.plan,'$.event.cancelReason'),
    cancelled_at=CASE WHEN json_extract(NEW.plan,'$.result.status')='cancelled' THEN NEW.stamp END
  WHERE id=json_extract(NEW.plan,'$.result.activityId') AND organizer_id=NEW.actor
    AND status='open' AND start_time>NEW.stamp AND rev+1=json_extract(NEW.plan,'$.result.rev');
  SELECT RAISE(ABORT,'event_missing') WHERE changes()<>1;

  -- 复用 0006，一次完成跨场状态、通知、各场版本和全局回执。内层忽略也不能当作成功。
  INSERT INTO enrollment_commits(ticket,plan,actor,stamp) VALUES(NEW.ticket,NEW.plan,NEW.actor,NEW.stamp);
  SELECT RAISE(ABORT,'management_missing') WHERE NOT EXISTS(
    SELECT 1 FROM enrollment_epoch WHERE singleton=1 AND last_commit=NEW.ticket
      AND revision>json_extract(NEW.plan,'$.epoch')
  );
END;
