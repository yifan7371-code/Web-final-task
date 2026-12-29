-- 已有评论保留为顶层评论。删除原评论时一并清除其下的发起人回复。
ALTER TABLE activity_comments ADD COLUMN parent_id TEXT REFERENCES activity_comments(id) ON DELETE CASCADE;
CREATE INDEX comments_by_parent ON activity_comments(parent_id);
