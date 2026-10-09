-- 文章和自定义页可保存封面；NULL 表示未设置。
ALTER TABLE posts ADD COLUMN cover_url TEXT;
