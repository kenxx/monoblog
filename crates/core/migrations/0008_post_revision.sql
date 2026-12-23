ALTER TABLE posts ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;

-- Include implicit FK changes (e.g. category deletion) and navigation updates.
-- UPDATE OF excludes the trigger's own revision-only UPDATE.
CREATE TRIGGER posts_revision_after_update
AFTER UPDATE OF slug, title, content_md, summary, cover_url, category_id, status,
    is_page, nav_order, comments_enabled, published_at, updated_at ON posts
BEGIN
    UPDATE posts SET revision = revision + 1 WHERE id = NEW.id;
END;

CREATE TRIGGER post_tags_revision_after_insert AFTER INSERT ON post_tags
BEGIN
    UPDATE posts SET revision = revision + 1 WHERE id = NEW.post_id;
END;

CREATE TRIGGER post_tags_revision_after_delete AFTER DELETE ON post_tags
BEGIN
    UPDATE posts SET revision = revision + 1 WHERE id = OLD.post_id;
END;

CREATE TRIGGER post_tags_revision_after_update AFTER UPDATE OF post_id, tag_id ON post_tags
WHEN NEW.post_id != OLD.post_id OR NEW.tag_id != OLD.tag_id
BEGIN
    UPDATE posts SET revision = revision + 1 WHERE id IN (OLD.post_id, NEW.post_id);
END;

-- The editor writes taxonomy names/slugs to the Markdown metadata as well as IDs.
CREATE TRIGGER tag_metadata_revision_after_update AFTER UPDATE OF name, slug ON tags
WHEN NEW.name IS NOT OLD.name OR NEW.slug IS NOT OLD.slug
BEGIN
    UPDATE posts SET revision = revision + 1
    WHERE id IN (SELECT post_id FROM post_tags WHERE tag_id = NEW.id);
END;

CREATE TRIGGER category_metadata_revision_after_update AFTER UPDATE OF name, slug ON categories
WHEN NEW.name IS NOT OLD.name OR NEW.slug IS NOT OLD.slug
BEGIN
    UPDATE posts SET revision = revision + 1 WHERE category_id = NEW.id;
END;
