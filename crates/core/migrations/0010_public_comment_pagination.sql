-- 支持单篇文章按批准状态与 id 游标读取。
CREATE INDEX idx_comments_post_status_id ON comments(post_id, status, id);
