-- 既有行和未指定选项的新行都无需签到。
ALTER TABLE activities ADD COLUMN check_in_enabled INTEGER NOT NULL
  DEFAULT 0 CHECK (check_in_enabled IN (0, 1));
