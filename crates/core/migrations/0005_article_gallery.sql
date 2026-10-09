-- 文章相册默认关闭；保留部署中已经存在的显式选择。
INSERT OR IGNORE INTO settings (key, value) VALUES ('article_gallery_enabled', '0');
