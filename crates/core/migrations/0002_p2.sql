-- monoblog 第 2 步：相册 / 评论 / 图床登记 / 设置（SQLite，直写普通 SQL）
-- 约定沿用 0001：时间一律存 UTC ISO8601 文本；硬删除；外键只做文档意义，
-- 实际的级联清理在 Rust 侧显式执行（sqlite 默认不强制外键）。

CREATE TABLE IF NOT EXISTS albums (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    name           TEXT NOT NULL,
    slug           TEXT NOT NULL UNIQUE,
    description    TEXT NOT NULL DEFAULT '',
    cover_photo_id INTEGER REFERENCES photos(id) ON DELETE SET NULL,
    sort_order     INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_albums_sort ON albums(sort_order, id);

CREATE TABLE IF NOT EXISTS photos (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    album_id   INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
    s3_key     TEXT NOT NULL,
    url        TEXT NOT NULL,
    thumb_url  TEXT NOT NULL DEFAULT '',
    caption    TEXT NOT NULL DEFAULT '',
    taken_at   TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_photos_album ON photos(album_id, sort_order, id);

CREATE TABLE IF NOT EXISTS comments (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id      INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    author_name  TEXT NOT NULL,
    author_email TEXT NOT NULL DEFAULT '',
    content      TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending', 'approved', 'rejected', 'spam')),
    ip_hash      TEXT NOT NULL DEFAULT '',
    created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id);
CREATE INDEX IF NOT EXISTS idx_comments_status ON comments(status, id);

-- media：文章写作素材（粘贴/拖拽上传的图片与附件）登记表；
-- 与 photos 分开：media 是写作素材，photos 是相册作品（计划书第 5 章）。
CREATE TABLE IF NOT EXISTS media (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    s3_key     TEXT NOT NULL,
    url        TEXT NOT NULL,
    kind       TEXT NOT NULL DEFAULT 'image' CHECK (kind IN ('image', 'file')),
    size       INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

-- settings：站点杂项（标题、副标题、评论总开关、CDN、构建记录等）。
CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT ''
);

INSERT OR IGNORE INTO settings (key, value) VALUES
    ('site_title', 'monoblog'),
    ('site_subtitle', ''),
    ('comments_default', '0'),
    ('cdn_url', ''),
    ('posts_per_page', '10');
