-- 活动表及旧回执保持原样。主键限制每场只有一张当前图片，历史回执不存图片。
CREATE TABLE activity_covers (
  activity_id TEXT PRIMARY KEY NOT NULL REFERENCES activities(id),
  version INTEGER NOT NULL CHECK (version > 0),
  upload_id TEXT NOT NULL UNIQUE,
  content_hash TEXT NOT NULL CHECK (length(content_hash) = 64),
  jpeg BLOB NOT NULL CHECK (typeof(jpeg) = 'blob' AND length(jpeg) BETWEEN 1 AND 122880),
  updated_at INTEGER NOT NULL
);

-- 通过一次写入提交文件与回执。即使下层触发器静默忽略其中一步，也要撤销整条语句。
CREATE VIEW cover_commits AS SELECT * FROM activity_covers;
CREATE TRIGGER commit_activity_cover INSTEAD OF INSERT ON cover_commits
BEGIN
  INSERT INTO activity_covers(activity_id, version, upload_id, content_hash, jpeg, updated_at)
  VALUES(NEW.activity_id, NEW.version, NEW.upload_id, NEW.content_hash, NEW.jpeg, NEW.updated_at)
  ON CONFLICT(activity_id) DO UPDATE SET version=excluded.version, upload_id=excluded.upload_id,
    content_hash=excluded.content_hash, jpeg=excluded.jpeg, updated_at=excluded.updated_at
  WHERE activity_covers.version+1=excluded.version;
  SELECT RAISE(ABORT,'cover_not_saved') WHERE NOT EXISTS (
    SELECT 1 FROM activity_covers WHERE activity_id=NEW.activity_id AND version=NEW.version
      AND upload_id=NEW.upload_id AND content_hash=NEW.content_hash AND jpeg=NEW.jpeg
  );

  -- 沿用发布的全局请求编号。cover 操作的 result_rev 指封面版本，预期版本恒为它减一。
  INSERT INTO activity_requests(request_id,actor_id,operation,target,content_hash,
    activity_id,result_rev,check_in_enabled,created_at)
  SELECT NEW.upload_id,organizer_id,'cover',id,NEW.content_hash,
    id,NEW.version,check_in_enabled,NEW.updated_at
  FROM activities WHERE id=NEW.activity_id AND organizer_id IS NOT NULL;
  SELECT RAISE(ABORT,'cover_receipt_missing') WHERE NOT EXISTS (
    SELECT 1 FROM activity_requests WHERE request_id=NEW.upload_id AND operation='cover'
      AND target=NEW.activity_id AND activity_id=NEW.activity_id AND result_rev=NEW.version
      AND content_hash=NEW.content_hash AND actor_id=(SELECT organizer_id FROM activities WHERE id=NEW.activity_id)
  );
END;
