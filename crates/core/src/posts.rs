//! 文章 CRUD：新建 / 查询 / 列表 / 更新 / 删除 / 发布 / 撤回 / 标签关联。

use crate::models::{NewPost, Post, PostDetail, PostStatus, Tag};
use crate::slug::{slugify, valid_slug};
use crate::{settings, utc_now_iso, Error};
use sqlx::SqlitePool;

async fn slug_exists(pool: &SqlitePool, slug: &str) -> Result<bool, Error> {
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM posts WHERE slug = ?")
        .bind(slug)
        .fetch_one(pool)
        .await?;
    Ok(n > 0)
}

/// 确保 slug 唯一：冲突时追加 -2、-3……
async fn unique_slug(pool: &SqlitePool, base: &str) -> Result<String, Error> {
    if !slug_exists(pool, base).await? {
        return Ok(base.to_string());
    }
    for n in 2..1000 {
        let cand = format!("{base}-{n}");
        if !slug_exists(pool, &cand).await? {
            return Ok(cand);
        }
    }
    Err(Error::InvalidInput("cannot find a unique slug".into()))
}

async fn category_exists(pool: &SqlitePool, id: i64) -> Result<bool, Error> {
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM categories WHERE id = ?")
        .bind(id)
        .fetch_one(pool)
        .await?;
    Ok(n > 0)
}

pub(crate) async fn tag_exists(pool: &SqlitePool, id: i64) -> Result<bool, Error> {
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tags WHERE id = ?")
        .bind(id)
        .fetch_one(pool)
        .await?;
    Ok(n > 0)
}

async fn check_tag_ids(pool: &SqlitePool, tag_ids: &[i64]) -> Result<(), Error> {
    for tid in tag_ids {
        if !tag_exists(pool, *tid).await? {
            return Err(Error::InvalidInput(format!("tag {tid} not found")));
        }
    }
    Ok(())
}

/// 替换式设置文章标签：先清后插（去重后 INSERT OR IGNORE）。
pub async fn set_post_tags(
    pool: &SqlitePool,
    post_id: i64,
    tag_ids: &[i64],
) -> Result<(), Error> {
    check_tag_ids(pool, tag_ids).await?;
    sqlx::query("DELETE FROM post_tags WHERE post_id = ?")
        .bind(post_id)
        .execute(pool)
        .await?;
    let mut seen = std::collections::HashSet::new();
    for tid in tag_ids {
        if seen.insert(*tid) {
            sqlx::query("INSERT OR IGNORE INTO post_tags (post_id, tag_id) VALUES (?, ?)")
                .bind(post_id)
                .bind(tid)
                .execute(pool)
                .await?;
        }
    }
    Ok(())
}

/// 取一篇文章的标签（按 tag id 排序）。
pub async fn tags_for_post(pool: &SqlitePool, post_id: i64) -> Result<Vec<Tag>, Error> {
    let tags = sqlx::query_as::<_, Tag>(
        "SELECT t.* FROM tags t JOIN post_tags pt ON pt.tag_id = t.id
         WHERE pt.post_id = ? ORDER BY t.id",
    )
    .bind(post_id)
    .fetch_all(pool)
    .await?;
    Ok(tags)
}

/// 新建文章。status 缺省为 draft；直接以 published 创建时会同时写入 published_at。
pub async fn create_post(pool: &SqlitePool, input: &NewPost) -> Result<Post, Error> {
    let title = input.title.trim();
    if title.is_empty() {
        return Err(Error::InvalidInput("title must not be empty".into()));
    }
    let status = match &input.status {
        None => PostStatus::Draft,
        Some(s) => PostStatus::parse(s)
            .ok_or_else(|| Error::InvalidInput("status must be draft|published".into()))?,
    };
    let base_slug = match &input.slug {
        Some(s) => {
            let s = s.trim().to_lowercase();
            if !valid_slug(&s) {
                return Err(Error::InvalidInput(
                    "slug must match [a-z0-9-] and not start/end with '-'".into(),
                ));
            }
            s
        }
        None => slugify(title, "post"),
    };
    let slug = unique_slug(pool, &base_slug).await?;

    if let Some(cid) = input.category_id {
        if !category_exists(pool, cid).await? {
            return Err(Error::InvalidInput(format!("category {cid} not found")));
        }
    }
    if let Some(tags) = &input.tags {
        check_tag_ids(pool, tags).await?;
    }
    if let Some(n) = input.nav_order {
        if n < 0 {
            return Err(Error::InvalidInput("nav_order must be >= 0".into()));
        }
    }

    let now = utc_now_iso();
    let published_at: Option<String> = match status {
        PostStatus::Published => Some(now.clone()),
        PostStatus::Draft => None,
    };
    let content_md = input.content_md.clone().unwrap_or_default();
    let summary = input.summary.clone().unwrap_or_default();
    let is_page = input.is_page.unwrap_or(false);
    let comments_enabled = input.comments_enabled.unwrap_or(false);
    let nav_order = input.nav_order.unwrap_or(0);

    let result = sqlx::query(
        "INSERT INTO posts (slug, title, content_md, summary, category_id, status,
                            is_page, nav_order, comments_enabled,
                            published_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&slug)
    .bind(title)
    .bind(&content_md)
    .bind(&summary)
    .bind(input.category_id)
    .bind(status.as_str())
    .bind(is_page)
    .bind(nav_order)
    .bind(comments_enabled)
    .bind(&published_at)
    .bind(&now)
    .bind(&now)
    .execute(pool)
    .await?;
    let id = result.last_insert_rowid();

    if let Some(tags) = &input.tags {
        set_post_tags(pool, id, tags).await?;
    }

    get_post(pool, id)
        .await?
        .ok_or(Error::InvalidInput("post vanished after insert".into()))
}

/// 按 id 取文章。
pub async fn get_post(pool: &SqlitePool, id: i64) -> Result<Option<Post>, Error> {
    let post = sqlx::query_as::<_, Post>("SELECT * FROM posts WHERE id = ?")
        .bind(id)
        .fetch_optional(pool)
        .await?;
    Ok(post)
}

/// 按 id 取文章详情（含标签）。
pub async fn get_post_detail(pool: &SqlitePool, id: i64) -> Result<Option<PostDetail>, Error> {
    let post = match get_post(pool, id).await? {
        Some(p) => p,
        None => return Ok(None),
    };
    let tags = tags_for_post(pool, id).await?;
    Ok(Some(PostDetail { post, tags }))
}

/// 按 slug 取文章（SSG / 公开评论用）。
pub async fn get_post_by_slug(pool: &SqlitePool, slug: &str) -> Result<Option<Post>, Error> {
    let post = sqlx::query_as::<_, Post>("SELECT * FROM posts WHERE slug = ?")
        .bind(slug)
        .fetch_optional(pool)
        .await?;
    Ok(post)
}

/// 文章列表（后台用）：可按状态过滤、按标题关键词检索，按 id 倒序。
pub async fn list_posts(
    pool: &SqlitePool,
    status: Option<&str>,
    q: Option<&str>,
    limit: i64,
    offset: i64,
) -> Result<(Vec<Post>, i64), Error> {
    if let Some(s) = status {
        if PostStatus::parse(s).is_none() {
            return Err(Error::InvalidInput("status must be draft|published".into()));
        }
    }
    let limit = limit.clamp(1, 100);
    let offset = offset.max(0);

    let posts = sqlx::query_as::<_, Post>(
        "SELECT * FROM posts
         WHERE (?1 IS NULL OR status = ?1)
           AND (?2 IS NULL OR title LIKE '%' || ?2 || '%')
         ORDER BY id DESC LIMIT ?3 OFFSET ?4",
    )
    .bind(status)
    .bind(q)
    .bind(limit)
    .bind(offset)
    .fetch_all(pool)
    .await?;

    let total: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM posts
         WHERE (?1 IS NULL OR status = ?1)
           AND (?2 IS NULL OR title LIKE '%' || ?2 || '%')",
    )
    .bind(status)
    .bind(q)
    .fetch_one(pool)
    .await?;

    Ok((posts, total))
}

/// 自定义导航页列表（is_page = 1），按 nav_order 排序。
/// published_only 为 true 时只取已发布（导出用），false 取全部（后台用）。
pub async fn list_pages(pool: &SqlitePool, published_only: bool) -> Result<Vec<Post>, Error> {
    let posts = if published_only {
        sqlx::query_as::<_, Post>(
            "SELECT * FROM posts WHERE is_page = 1 AND status = 'published'
             ORDER BY nav_order, id",
        )
        .fetch_all(pool)
        .await?
    } else {
        sqlx::query_as::<_, Post>("SELECT * FROM posts WHERE is_page = 1 ORDER BY nav_order, id")
            .fetch_all(pool)
            .await?
    };
    Ok(posts)
}

/// 评论是否对某篇文章真正开启：
/// 站点总开关（settings.comments_default = "1"）与文章开关（comments_enabled）两级都开才算开。
pub async fn comments_effective(pool: &SqlitePool, post: &Post) -> Result<bool, Error> {
    if !post.comments_enabled {
        return Ok(false);
    }
    Ok(settings::get_setting(pool, "comments_default")
        .await?
        .as_deref()
        == Some("1"))
}

/// 更新文章。slug 发布后不可改（保证外链长期有效）。
pub async fn update_post(
    pool: &SqlitePool,
    id: i64,
    patch: &crate::models::PostPatch,
) -> Result<Option<Post>, Error> {
    let existing = match get_post(pool, id).await? {
        Some(p) => p,
        None => return Ok(None),
    };

    if let Some(slug) = &patch.slug {
        let slug = slug.trim().to_lowercase();
        if !valid_slug(&slug) {
            return Err(Error::InvalidInput("invalid slug".into()));
        }
        if existing.status_enum() == Some(PostStatus::Published) && slug != existing.slug {
            return Err(Error::InvalidInput(
                "slug is immutable after publish".into(),
            ));
        }
        if slug != existing.slug && slug_exists(pool, &slug).await? {
            return Err(Error::InvalidInput("slug already exists".into()));
        }
    }
    if let Some(t) = &patch.title {
        if t.trim().is_empty() {
            return Err(Error::InvalidInput("title must not be empty".into()));
        }
    }
    if let Some(cid) = patch.category_id {
        if !category_exists(pool, cid).await? {
            return Err(Error::InvalidInput(format!("category {cid} not found")));
        }
    }
    if let Some(tags) = &patch.tags {
        check_tag_ids(pool, tags).await?;
    }
    if let Some(n) = patch.nav_order {
        if n < 0 {
            return Err(Error::InvalidInput("nav_order must be >= 0".into()));
        }
    }

    // 动态拼 UPDATE（普通 SQL，无方言依赖）。
    let mut sets: Vec<&str> = Vec::new();
    if patch.title.is_some() {
        sets.push("title = ?");
    }
    if patch.slug.is_some() {
        sets.push("slug = ?");
    }
    if patch.content_md.is_some() {
        sets.push("content_md = ?");
    }
    if patch.summary.is_some() {
        sets.push("summary = ?");
    }
    if patch.category_id.is_some() {
        sets.push("category_id = ?");
    }
    if patch.is_page.is_some() {
        sets.push("is_page = ?");
    }
    if patch.nav_order.is_some() {
        sets.push("nav_order = ?");
    }
    if patch.comments_enabled.is_some() {
        sets.push("comments_enabled = ?");
    }
    if !sets.is_empty() {
        sets.push("updated_at = ?");
        let sql = format!("UPDATE posts SET {} WHERE id = ?", sets.join(", "));

        let now = utc_now_iso();
        let mut query = sqlx::query(&sql);
        if let Some(t) = &patch.title {
            query = query.bind(t.trim());
        }
        if let Some(s) = &patch.slug {
            query = query.bind(s.trim().to_lowercase());
        }
        if let Some(c) = &patch.content_md {
            query = query.bind(c);
        }
        if let Some(s) = &patch.summary {
            query = query.bind(s);
        }
        if let Some(cid) = patch.category_id {
            query = query.bind(cid);
        }
        if let Some(v) = patch.is_page {
            query = query.bind(v);
        }
        if let Some(n) = patch.nav_order {
            query = query.bind(n);
        }
        if let Some(v) = patch.comments_enabled {
            query = query.bind(v);
        }
        query = query.bind(&now).bind(id);
        query.execute(pool).await?;
    }

    // 标签是替换式：整体替换。
    if let Some(tags) = &patch.tags {
        set_post_tags(pool, id, tags).await?;
    }

    get_post(pool, id).await
}

/// 硬删除文章（计划书约定：第一版直接硬删除 + 依赖备份兜底）。
/// 评论随文章一并删除（外键语义在 Rust 侧显式执行）。
pub async fn delete_post(pool: &SqlitePool, id: i64) -> Result<bool, Error> {
    sqlx::query("DELETE FROM post_tags WHERE post_id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    sqlx::query("DELETE FROM comments WHERE post_id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    let result = sqlx::query("DELETE FROM posts WHERE id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    Ok(result.rows_affected() > 0)
}

/// 发布：draft → published，同时写入 published_at（幂等：已发布则直接返回）。
pub async fn publish_post(pool: &SqlitePool, id: i64) -> Result<Option<Post>, Error> {
    let post = match get_post(pool, id).await? {
        Some(p) => p,
        None => return Ok(None),
    };
    if post.status_enum() == Some(PostStatus::Published) {
        return Ok(Some(post));
    }
    let now = utc_now_iso();
    sqlx::query("UPDATE posts SET status = 'published', published_at = ?, updated_at = ? WHERE id = ?")
        .bind(&now)
        .bind(&now)
        .bind(id)
        .execute(pool)
        .await?;
    get_post(pool, id).await
}

/// 撤回：published → draft（保留 published_at 作为历史记录）。
pub async fn unpublish_post(pool: &SqlitePool, id: i64) -> Result<Option<Post>, Error> {
    let post = match get_post(pool, id).await? {
        Some(p) => p,
        None => return Ok(None),
    };
    if post.status_enum() == Some(PostStatus::Draft) {
        return Ok(Some(post));
    }
    let now = utc_now_iso();
    sqlx::query("UPDATE posts SET status = 'draft', updated_at = ? WHERE id = ?")
        .bind(&now)
        .bind(id)
        .execute(pool)
        .await?;
    get_post(pool, id).await
}

/// 列出全部已发布文章（SSG 用），按发布时间倒序；导航页不算文章。
pub async fn list_published(pool: &SqlitePool) -> Result<Vec<Post>, Error> {
    let posts = sqlx::query_as::<_, Post>(
        "SELECT * FROM posts WHERE status = 'published' AND is_page = 0
         ORDER BY published_at DESC, id DESC",
    )
    .fetch_all(pool)
    .await?;
    Ok(posts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::models::{NewTag, PostPatch};

    async fn test_pool() -> (SqlitePool, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let url = format!("sqlite:{}/test.db", dir.path().display());
        let pool = db::connect(&url).await.unwrap();
        (pool, dir)
    }

    async fn make_tag(pool: &SqlitePool, name: &str) -> i64 {
        let t = crate::tags::create_tag(pool, &NewTag { name: name.into(), slug: None })
            .await
            .unwrap();
        t.id
    }

    fn new_post(title: &str) -> NewPost {
        NewPost {
            title: title.into(),
            slug: None,
            content_md: Some("hello".into()),
            summary: None,
            category_id: None,
            status: None,
            tags: None,
            comments_enabled: None,
            is_page: None,
            nav_order: None,
        }
    }

    #[tokio::test]
    async fn create_with_tags_and_flags() {
        let (pool, _dir) = test_pool().await;
        let t1 = make_tag(&pool, "rust").await;
        let t2 = make_tag(&pool, "life").await;
        let mut input = new_post("带标签的文章");
        input.tags = Some(vec![t1, t2]);
        input.comments_enabled = Some(true);
        input.is_page = Some(false);
        input.nav_order = Some(3);
        let post = create_post(&pool, &input).await.unwrap();
        assert!(post.comments_enabled);
        assert_eq!(post.nav_order, 3);
        assert!(!post.is_page);

        let detail = get_post_detail(&pool, post.id).await.unwrap().unwrap();
        let names: Vec<_> = detail.tags.iter().map(|t| t.name.as_str()).collect();
        assert_eq!(names, vec!["rust", "life"]);

        // 替换式更新标签
        let patch = PostPatch { tags: Some(vec![t2]), ..Default::default() };
        update_post(&pool, post.id, &patch).await.unwrap();
        let detail = get_post_detail(&pool, post.id).await.unwrap().unwrap();
        assert_eq!(detail.tags.len(), 1);
        assert_eq!(detail.tags[0].name, "life");

        // 不存在的标签 id 报错
        let patch = PostPatch { tags: Some(vec![99999]), ..Default::default() };
        assert!(matches!(
            update_post(&pool, post.id, &patch).await,
            Err(Error::InvalidInput(_))
        ));
    }

    #[tokio::test]
    async fn list_pages_and_comments_effective() {
        let (pool, _dir) = test_pool().await;
        let mut p = new_post("关于页");
        p.is_page = Some(true);
        p.nav_order = Some(2);
        p.status = Some("published".into());
        let page = create_post(&pool, &p).await.unwrap();
        assert!(page.is_page);

        let mut d = new_post("草稿页");
        d.is_page = Some(true);
        d.status = Some("draft".into());
        create_post(&pool, &d).await.unwrap();

        let all = list_pages(&pool, false).await.unwrap();
        assert_eq!(all.len(), 2);
        let published = list_pages(&pool, true).await.unwrap();
        assert_eq!(published.len(), 1);
        assert_eq!(published[0].id, page.id);

        // effective 规则：两级都开才算开
        let mut art = new_post("评论测试");
        art.comments_enabled = Some(true);
        art.status = Some("published".into());
        let art = create_post(&pool, &art).await.unwrap();
        // 默认 comments_default=0 → 不生效
        assert!(!comments_effective(&pool, &art).await.unwrap());
        settings::set_setting(&pool, "comments_default", "1").await.unwrap();
        assert!(comments_effective(&pool, &art).await.unwrap());
        // 文章级关闭 → 不生效
        let patch = PostPatch { comments_enabled: Some(false), ..Default::default() };
        let art = update_post(&pool, art.id, &patch).await.unwrap().unwrap();
        assert!(!comments_effective(&pool, &art).await.unwrap());
    }
}
