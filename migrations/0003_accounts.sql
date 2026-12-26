-- 增量迁移，不改动已有场次与报名。
CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE
    CHECK(length(username) BETWEEN 4 AND 20 AND username NOT GLOB '*[^a-z0-9_]*'),
  nickname TEXT NOT NULL,
  password_record TEXT NOT NULL,
  auth_version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  token_digest TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  auth_version INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expiry ON sessions(expires_at);

-- 同一次 UPDATE 内作废全部设备，避免先改密后清理之间留下窗口。
CREATE TRIGGER revoke_on_password_change AFTER UPDATE OF password_record ON users
BEGIN
  DELETE FROM sessions WHERE user_id = NEW.id;
END;

CREATE TABLE auth_limits (
  bucket TEXT PRIMARY KEY NOT NULL,
  hits INTEGER NOT NULL,
  until_ms INTEGER NOT NULL
);
CREATE INDEX limits_expiry ON auth_limits(until_ms);
