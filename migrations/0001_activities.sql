CREATE TABLE activities (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('sports','lecture','club','volunteer','tech')),
  description TEXT NOT NULL,
  location TEXT NOT NULL,
  start_time INTEGER NOT NULL,
  end_time INTEGER NOT NULL CHECK (end_time > start_time),
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  waitlist_limit INTEGER NOT NULL CHECK (waitlist_limit >= 0),
  rev INTEGER NOT NULL DEFAULT 1 CHECK (rev > 0)
);

-- A1 只投影每场人数。预览用的虚构报名不作为账号或登录凭据。
CREATE TABLE enrollments (
  id TEXT PRIMARY KEY NOT NULL,
  activity_id TEXT NOT NULL REFERENCES activities(id),
  user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('enrolled','waitlisted','withdrawn'))
);
CREATE UNIQUE INDEX active_enrollment ON enrollments(activity_id, user_id)
  WHERE status <> 'withdrawn';
CREATE INDEX enrollment_counts ON enrollments(activity_id, status);
