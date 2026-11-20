//! 文章 CRUD：新建 / 查询 / 列表 / 更新 / 删除 / 发布 / 撤回 / 标签关联。

use crate::models::{NewPost, Post, PostDetail, PostStatus};
use crate::slug::{normalize_explicit_slug, slugify, with_suffix};
use crate::{settings, utc_now_iso, Error};
use sqlx::{SqliteConnection, SqlitePool};

mod cover;
mod list;
mod navigation;
mod tag_links;
use cover::normalize_cover_url;
pub use list::list_posts;
pub use navigation::reorder_pages;
use tag_links::set_post_tags_in_transaction;
pub use tag_links::{set_post_tags, tags_for_post};

async fn slug_exists(conn: &mut SqliteConnection, slug: &str) -> Result<bool, Error> {
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM posts WHERE slug = ?")
        .bind(slug)
        .fetch_one(&mut *conn)
        .await?;
    Ok(n > 0)
}

/// 确保 slug 唯一：冲突时追加 -2、-3……
async fn unique_slug(conn: &mut SqliteConnection, base: &str) -> Result<String, Error> {
    for n in 1..1000 {
        let candidate = if n == 1 {
            base.to_string()
        } else {
            with_suffix(base, n)
        };
        let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM posts WHERE slug = ?)")
            .bind(&candidate)
            .fetch_one(&mut *conn)
            .await?;
        if !exists {
            return Ok(candidate);
        }
    }
    Err(Error::InvalidInput("cannot find a unique slug".into()))
}

async fn category_exists(conn: &mut SqliteConnection, id: i64) -> Result<bool, Error> {
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM categories WHERE id = ?")
        .bind(id)
        .fetch_one(&mut *conn)
        .await?;
    Ok(n > 0)
}

pub(crate) async fn tag_exists(conn: &mut SqliteConnection, id: i64) -> Result<bool, Error> {
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tags WHERE id = ?")
        .bind(id)
        .fetch_one(&mut *conn)
        .await?;
    Ok(n > 0)
}

async fn check_tag_ids(conn: &mut SqliteConnection, tag_ids: &[i64]) -> Result<(), Error> {
    for tid in tag_ids {
        if !tag_exists(conn, *tid).await? {
            return Err(Error::InvalidInput(format!("tag {tid} not found")));
        }
    }
    Ok(())
}

/// 新建文章。status 缺省为 draft；直接以 published 创建时会同时写入 published_at。
pub async fn create_post(pool: &SqlitePool, input: &NewPost) -> Result<Post, Error> {
    Ok(create_post_detail(pool, input).await?.post)
}

pub async fn create_post_detail(pool: &SqlitePool, input: &NewPost) -> Result<PostDetail, Error> {
    let title = input.title.trim();
    if title.is_empty() {
        return Err(Error::InvalidInput("title must not be empty".into()));
    }
    let status = match &input.status {
        None => PostStatus::Draft,
        Some(s) => PostStatus::parse(s)
            .ok_or_else(|| Error::InvalidInput("status must be draft|published".into()))?,
    };
    let cover_url = normalize_cover_url(input.cover_url.as_deref())?;
    let base_slug = match &input.slug {
        Some(s) => normalize_explicit_slug(s, "post")?,
        None => slugify(title, "post"),
    };
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let slug = unique_slug(&mut tx, &base_slug).await?;

    if let Some(cid) = input.category_id {
        if !category_exists(&mut tx, cid).await? {
            return Err(Error::InvalidInput(format!("category {cid} not found")));
        }
    }
    if let Some(tags) = &input.tags {
        check_tag_ids(&mut tx, tags).await?;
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
        "INSERT INTO posts (slug, title, content_md, summary, cover_url, category_id, status,
                            is_page, nav_order, comments_enabled,
                            published_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&slug)
    .bind(title)
    .bind(&content_md)
    .bind(&summary)
    .bind(cover_url)
    .bind(input.category_id)
    .bind(status.as_str())
    .bind(is_page)
    .bind(nav_order)
    .bind(comments_enabled)
    .bind(&published_at)
    .bind(&now)
    .bind(&now)
    .execute(&mut *tx)
    .await?;
    let id = result.last_insert_rowid();

    if let Some(tags) = &input.tags {
        set_post_tags_in_transaction(&mut tx, id, tags).await?;
    }

    let detail = detail_on(&mut tx, id)
        .await?
        .ok_or(Error::InvalidInput("post vanished after insert".into()))?;
    tx.commit().await?;
    Ok(detail)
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
    let mut tx = pool.begin().await?;
    let detail = detail_on(&mut tx, id).await?;
    tx.commit().await?;
    Ok(detail)
}

async fn detail_on(conn: &mut SqliteConnection, id: i64) -> Result<Option<PostDetail>, Error> {
    let post = match sqlx::query_as::<_, Post>("SELECT * FROM posts WHERE id = ?")
        .bind(id)
        .fetch_optional(&mut *conn)
        .await?
    {
        Some(p) => p,
        None => return Ok(None),
    };
    let tags = tag_links::tags_for_post_on(conn, id).await?;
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
    Ok(update_post_inner(pool, id, None, patch)
        .await?
        .map(|d| d.post))
}

pub async fn update_post_if_current(
    pool: &SqlitePool,
    id: i64,
    revision: i64,
    patch: &crate::models::PostPatch,
) -> Result<Option<PostDetail>, Error> {
    update_post_inner(pool, id, Some(revision), patch).await
}

async fn update_post_inner(
    pool: &SqlitePool,
    id: i64,
    revision: Option<i64>,
    patch: &crate::models::PostPatch,
) -> Result<Option<PostDetail>, Error> {
    // The lock covers revision, content/tag writes, and the returned snapshot.
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let existing = match sqlx::query_as::<_, Post>("SELECT * FROM posts WHERE id = ?")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
    {
        Some(p) => p,
        None => return Ok(None),
    };

    if revision.is_some_and(|revision| revision != existing.revision) {
        return Err(Error::PostRevisionConflict);
    }

    let slug = patch
        .slug
        .as_deref()
        .map(|value| normalize_explicit_slug(value, "post"))
        .transpose()?;
    if let Some(slug) = &slug {
        if existing.published_at.is_some() && *slug != existing.slug {
            return Err(Error::InvalidInput(
                "slug is immutable after publish".into(),
            ));
        }
        if *slug != existing.slug && slug_exists(&mut tx, slug).await? {
            return Err(Error::InvalidInput("slug already exists".into()));
        }
    }
    if let Some(t) = &patch.title {
        if t.trim().is_empty() {
            return Err(Error::InvalidInput("title must not be empty".into()));
        }
    }
    if let Some(Some(cid)) = patch.category_id {
        if !category_exists(&mut tx, cid).await? {
            return Err(Error::InvalidInput(format!("category {cid} not found")));
        }
    }
    if let Some(tags) = &patch.tags {
        check_tag_ids(&mut tx, tags).await?;
    }
    if let Some(n) = patch.nav_order {
        if n < 0 {
            return Err(Error::InvalidInput("nav_order must be >= 0".into()));
        }
    }
    let cover_url = patch
        .cover_url
        .as_ref()
        .map(|value| normalize_cover_url(value.as_deref()))
        .transpose()?;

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
    if cover_url.is_some() {
        sets.push("cover_url = ?");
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
    if !sets.is_empty() || patch.tags.is_some() {
        sets.push("updated_at = ?");
        let sql = format!("UPDATE posts SET {} WHERE id = ?", sets.join(", "));

        let now = utc_now_iso();
        // 动态 SQL 仅含代码内的固定列名和 ? 占位符；外部值全部通过 bind 传入。
        let mut query = sqlx::query(sqlx::AssertSqlSafe(sql.as_str()));
        if let Some(t) = &patch.title {
            query = query.bind(t.trim());
        }
        if let Some(s) = &slug {
            query = query.bind(s);
        }
        if let Some(c) = &patch.content_md {
            query = query.bind(c);
        }
        if let Some(s) = &patch.summary {
            query = query.bind(s);
        }
        if let Some(value) = cover_url {
            query = query.bind(value);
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
        query.execute(&mut *tx).await?;
    }

    // 标签是替换式：整体替换。
    if let Some(tags) = &patch.tags {
        set_post_tags_in_transaction(&mut tx, id, tags).await?;
    }

    let detail = detail_on(&mut tx, id).await?;
    tx.commit().await?;
    Ok(detail)
}

/// 硬删除文章（计划书约定：第一版直接硬删除 + 依赖备份兜底）。
/// 标签关联与评论通过外键在同一条语句中级联删除。
pub async fn delete_post(pool: &SqlitePool, id: i64) -> Result<bool, Error> {
    let result = sqlx::query("DELETE FROM posts WHERE id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    Ok(result.rows_affected() > 0)
}

/// 发布：draft → published，同时写入 published_at（幂等：已发布则直接返回）。
pub async fn publish_post(pool: &SqlitePool, id: i64) -> Result<Option<Post>, Error> {
    let now = utc_now_iso();
    sqlx::query("UPDATE posts SET status = 'published', published_at = COALESCE(published_at, ?), updated_at = ? WHERE id = ? AND status = 'draft'")
        .bind(&now)
        .bind(&now)
        .bind(id)
        .execute(pool)
        .await?;
    get_post(pool, id).await
}

/// 撤回：published → draft（保留 published_at 作为历史记录）。
pub async fn unpublish_post(pool: &SqlitePool, id: i64) -> Result<Option<Post>, Error> {
    let now = utc_now_iso();
    sqlx::query(
        "UPDATE posts SET status = 'draft', updated_at = ? WHERE id = ? AND status = 'published'",
    )
    .bind(&now)
    .bind(id)
    .execute(pool)
    .await?;
    get_post(pool, id).await
}

mod revision;
pub use revision::{delete_post_if_current, set_status_if_current};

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
mod tests;

#[cfg(test)]
mod cover_tests;

#[cfg(test)]
mod navigation_tests;
