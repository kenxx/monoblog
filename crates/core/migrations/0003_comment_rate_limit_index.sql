-- 按 IP 和一小时时间窗口统计配额，避免每次访客提交扫描全量评论。
CREATE INDEX IF NOT EXISTS idx_comments_ip_created ON comments(ip_hash, created_at);
