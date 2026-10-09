-- 自动文章相册的公开名称与描述；保留已有的显式配置。
INSERT OR IGNORE INTO settings (key, value) VALUES ('article_gallery_name', '文章相册');
INSERT OR IGNORE INTO settings (key, value) VALUES ('article_gallery_description', '自动收集已发布文章的封面与正文图片，点击图片可阅读原文。');
