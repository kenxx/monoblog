-- 单一的不透明版本标识，与影响静态站的内容写入一起提交。
CREATE TABLE publication_revision (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    revision TEXT NOT NULL
);
INSERT INTO publication_revision VALUES (1, lower(hex(randomblob(16))));

CREATE TRIGGER publication_revision_posts_insert
AFTER INSERT ON posts
WHEN NEW.status = 'published'
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_posts_update
AFTER UPDATE ON posts
WHEN OLD.status = 'published' OR NEW.status = 'published'
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_posts_delete
AFTER DELETE ON posts
WHEN OLD.status = 'published'
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_post_tags_insert
AFTER INSERT ON post_tags
WHEN EXISTS (SELECT 1 FROM posts WHERE id = NEW.post_id AND status = 'published')
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_post_tags_update
AFTER UPDATE ON post_tags
WHEN EXISTS (SELECT 1 FROM posts WHERE id = OLD.post_id AND status = 'published') OR EXISTS (SELECT 1 FROM posts WHERE id = NEW.post_id AND status = 'published')
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_post_tags_delete
AFTER DELETE ON post_tags
WHEN EXISTS (SELECT 1 FROM posts WHERE id = OLD.post_id AND status = 'published')
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_categories_insert
AFTER INSERT ON categories
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_categories_update
AFTER UPDATE ON categories
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_categories_delete
AFTER DELETE ON categories
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_tags_insert
AFTER INSERT ON tags
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_tags_update
AFTER UPDATE ON tags
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_tags_delete
AFTER DELETE ON tags
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_albums_insert
AFTER INSERT ON albums
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_albums_update
AFTER UPDATE ON albums
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_albums_delete
AFTER DELETE ON albums
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_photos_insert
AFTER INSERT ON photos
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_photos_update
AFTER UPDATE ON photos
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_photos_delete
AFTER DELETE ON photos
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_settings_insert
AFTER INSERT ON settings
WHEN NEW.key IN ('site_title', 'site_subtitle', 'cdn_url', 'posts_per_page', 'comments_default', 'article_gallery_enabled', 'article_gallery_name', 'article_gallery_description')
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_settings_update
AFTER UPDATE ON settings
WHEN (OLD.key IN ('site_title', 'site_subtitle', 'cdn_url', 'posts_per_page', 'comments_default', 'article_gallery_enabled', 'article_gallery_name', 'article_gallery_description') OR NEW.key IN ('site_title', 'site_subtitle', 'cdn_url', 'posts_per_page', 'comments_default', 'article_gallery_enabled', 'article_gallery_name', 'article_gallery_description')) AND (OLD.key IS NOT NEW.key OR OLD.value IS NOT NEW.value)
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;

CREATE TRIGGER publication_revision_settings_delete
AFTER DELETE ON settings
WHEN OLD.key IN ('site_title', 'site_subtitle', 'cdn_url', 'posts_per_page', 'comments_default', 'article_gallery_enabled', 'article_gallery_name', 'article_gallery_description')
BEGIN
    UPDATE publication_revision SET revision = lower(hex(randomblob(16))) WHERE singleton = 1;
END;
