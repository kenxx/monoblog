//! 有界评论查询；公开投影不读取邮箱、IP 哈希或文章正文。

use crate::{
    models::{AdminComment, CommentStatus, PublicComment},
    Error,
};
use sqlx::{QueryBuilder, Sqlite, SqlitePool};

pub struct CommentPage<T> {
    pub items: Vec<T>,
    pub next_cursor: Option<i64>,
}

pub async fn commentable_post_id(pool: &SqlitePool, slug: &str) -> Result<Option<i64>, Error> {
    Ok(sqlx::query_scalar(
        "SELECT id FROM posts
         WHERE slug = ? AND status = 'published' AND comments_enabled = 1
         AND (SELECT value FROM settings WHERE key = 'comments_default') = '1'",
    )
    .bind(slug)
    .fetch_optional(pool)
    .await?)
}

pub async fn admin_page(
    pool: &SqlitePool,
    status: Option<&str>,
    before: Option<i64>,
    term: Option<&str>,
    limit: i64,
) -> Result<CommentPage<AdminComment>, Error> {
    if status.is_some_and(|s| CommentStatus::parse(s).is_none()) {
        return Err(Error::InvalidInput(
            "status must be pending|approved|rejected|spam".into(),
        ));
    }
    let term = term.map(str::trim).filter(|s| !s.is_empty());
    if term.is_some_and(|s| s.chars().count() > 100) {
        return Err(Error::InvalidInput(
            "search term must be at most 100 characters".into(),
        ));
    }
    let limit = limit.clamp(1, 100);
    // 现有内部行类型保留兼容字段，分页查询不读取邮箱。
    let mut query = QueryBuilder::<Sqlite>::new(
        "SELECT c.id, c.post_id, p.title AS post_title, c.author_name, '' AS author_email,
                c.content, c.status, c.created_at
         FROM comments c JOIN posts p ON p.id = c.post_id WHERE 1=1",
    );
    if let Some(status) = status {
        query.push(" AND c.status = ").push_bind(status);
    }
    if let Some(before) = before {
        query.push(" AND c.id < ").push_bind(before);
    }
    if let Some(term) = term {
        query.push(" AND instr(lower(c.author_name || char(10) || c.content || char(10) || p.title), lower(")
            .push_bind(term)
            .push(")) > 0");
    }
    query
        .push(" ORDER BY c.id DESC LIMIT ")
        .push_bind(limit + 1);
    let mut items: Vec<AdminComment> = query.build_query_as().fetch_all(pool).await?;
    let next_cursor = if items.len() > limit as usize {
        items.pop();
        items.last().map(|item| item.id)
    } else {
        None
    };
    Ok(CommentPage { items, next_cursor })
}

pub async fn public_page(
    pool: &SqlitePool,
    post_id: i64,
    after: Option<i64>,
    limit: i64,
) -> Result<CommentPage<PublicComment>, Error> {
    let limit = limit.clamp(1, 100);
    let mut items: Vec<PublicComment> = sqlx::query_as(
        "SELECT id, author_name, content, created_at FROM comments
         WHERE post_id = ? AND status = 'approved' AND id > ? ORDER BY id ASC LIMIT ?",
    )
    .bind(post_id)
    .bind(after.unwrap_or(0).max(0))
    .bind(limit + 1)
    .fetch_all(pool)
    .await?;
    let next_cursor = if items.len() > limit as usize {
        items.pop();
        items.last().map(|item| item.id)
    } else {
        None
    };
    Ok(CommentPage { items, next_cursor })
}
