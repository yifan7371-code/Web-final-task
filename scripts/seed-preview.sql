-- 只用于本地或独立预览库。重复执行不覆盖改动。时间为北京时间 2027-03-06。
-- 约球刻意省略签到字段，沿用旧数据默认值。
INSERT INTO activities (id, title, category, description, location, start_time,
  end_time, capacity, waitlist_limit)
VALUES ('pickup-basketball', '周六篮球约球', 'sports',
  '在东区篮球场集合，现场分队打半场。请穿运动鞋，自带饮用水。', '东区篮球场 2 号场',
  1804316400000, 1804321800000, 10, 3)
ON CONFLICT(id) DO NOTHING;

INSERT INTO activities (id, title, category, description, location, start_time,
  end_time, capacity, waitlist_limit, check_in_enabled)
VALUES ('campus-lecture', '校园讲座：读懂夜空', 'lecture',
  '从春季星图认识常见星座。请提前到场，在入口出示个人活动票。', '图书馆报告厅',
  1804330800000, 1804336200000, 30, 5, 1)
ON CONFLICT(id) DO NOTHING;

INSERT INTO enrollments (id, activity_id, user_id, status) VALUES
  ('preview-1', 'pickup-basketball', 'preview-a', 'enrolled'),
  ('preview-2', 'pickup-basketball', 'preview-b', 'enrolled'),
  ('preview-3', 'pickup-basketball', 'preview-c', 'withdrawn'),
  ('preview-4', 'campus-lecture', 'preview-b', 'enrolled')
ON CONFLICT(id) DO NOTHING;
