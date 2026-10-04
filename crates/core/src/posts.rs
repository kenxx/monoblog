//! 文章 CRUD（最小集）：新建 / 查询 / 列表 / 更新 / 删除 / 发布 / 撤回。

use crate::models::{NewPost, Post, PostPatch, PostStatus};
use crate::{utc_now_iso, Error};
use sqlx::SqlitePool;

/// 把标题转成 URL 友好的 slug；中文等无法转写的标题回退为时间戳形式。
fn slugify(title: &str) -> String {
    let mut out = String::new();
    let mut last_dash = true; // 开头视为已有分隔符，避免前导 '-'
    for ch in title.to_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            last_dash = false;
        } else if !last_dash {
            out.push('-');
            last_dash = true;
        }
    }
    let slug = out.trim_matches('-').to_string();
    if slug.is_empty() {
        format!("post-{}", chrono::Utc::now().timestamp())
    } else {
        slug
    }
}

fn valid_slug(slug: &str) -> bool {
    !slug.is_empty()
        && slug.len() <= 200
        && slug
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
        && !slug.starts_with('-')
        && !slug.ends_with('-')
        && !slug.contains("--")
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

async fn slug_exists(pool: &SqlitePool, slug: &str) -> Result<bool, Error> {
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM posts WHERE slug = ?")
        .bind(slug)
        .fetch_one(pool)
        .await?;
    Ok(n > 0)
}

async fn category_exists(pool: &SqlitePool, id: i64) -> Result<bool, Error> {
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM categories WHERE id = ?")
        .bind(id)
        .fetch_one(pool)
        .await?;
    Ok(n > 0)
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
        None => slugify(title),
    };
    let slug = unique_slug(pool, &base_slug).await?;

    if let Some(cid) = input.category_id {
        if !category_exists(pool, cid).await? {
            return Err(Error::InvalidInput(format!("category {cid} not found")));
        }
    }

    let now = utc_now_iso();
    let published_at: Option<String> = match status {
        PostStatus::Published => Some(now.clone()),
        PostStatus::Draft => None,
    };
    let content_md = input.content_md.clone().unwrap_or_default();
    let summary = input.summary.clone().unwrap_or_default();

    let result = sqlx::query(
        "INSERT INTO posts (slug, title, content_md, summary, category_id, status, published_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&slug)
    .bind(title)
    .bind(&content_md)
    .bind(&summary)
    .bind(input.category_id)
    .bind(status.as_str())
    .bind(&published_at)
    .bind(&now)
    .bind(&now)
    .execute(pool)
    .await?;
    let id = result.last_insert_rowid();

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

/// 按 slug 取文章（SSG 用）。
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

/// 更新文章。slug 发布后不可改（保证外链长期有效）。
pub async fn update_post(
    pool: &SqlitePool,
    id: i64,
    patch: &PostPatch,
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
    if sets.is_empty() {
        return Ok(Some(existing));
    }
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
    query = query.bind(&now).bind(id);
    query.execute(pool).await?;

    get_post(pool, id).await
}

/// 硬删除文章（计划书约定：第一版直接硬删除 + 依赖备份兜底）。
pub async fn delete_post(pool: &SqlitePool, id: i64) -> Result<bool, Error> {
    sqlx::query("DELETE FROM post_tags WHERE post_id = ?")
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

/// 列出全部已发布文章（SSG 用），按发布时间倒序。
pub async fn list_published(pool: &SqlitePool) -> Result<Vec<Post>, Error> {
    let posts = sqlx::query_as::<_, Post>(
        "SELECT * FROM posts WHERE status = 'published' AND is_page = 0
         ORDER BY published_at DESC, id DESC",
    )
    .fetch_all(pool)
    .await?;
    Ok(posts)
}
