//! 后台文章列表投影；分页记录与总数来自同一 SQLite 快照。

use crate::{models::PostStatus, Error};
use sqlx::{QueryBuilder, Sqlite, SqlitePool};

#[derive(serde::Serialize, sqlx::FromRow)]
pub struct PostSummary {
    id: i64,
    title: String,
    slug: String,
    summary: String,
    cover_url: Option<String>,
    status: String,
    is_page: bool,
    revision: i64,
}

fn filters(query: &mut QueryBuilder<Sqlite>, status: Option<&str>, term: Option<&str>) {
    query.push(" WHERE 1=1");
    if let Some(status) = status {
        query.push(" AND status = ").push_bind(status);
    }
    if let Some(term) = term {
        query
            .push(" AND title LIKE '%' || ")
            .push_bind(term)
            .push(" || '%'");
    }
}

pub async fn list_posts(
    pool: &SqlitePool,
    status: Option<&str>,
    term: Option<&str>,
    limit: i64,
    offset: i64,
) -> Result<(Vec<PostSummary>, i64), Error> {
    if status.is_some_and(|status| PostStatus::parse(status).is_none()) {
        return Err(Error::InvalidInput("status must be draft|published".into()));
    }
    let limit = limit.clamp(1, 100);
    let offset = offset.max(0);
    let mut tx = pool.begin().await?;
    let mut records = QueryBuilder::new(
        "SELECT id, title, slug, summary, cover_url, status, is_page, revision FROM posts",
    );
    filters(&mut records, status, term);
    records
        .push(" ORDER BY id DESC LIMIT ")
        .push_bind(limit)
        .push(" OFFSET ")
        .push_bind(offset);
    let posts = records.build_query_as().fetch_all(&mut *tx).await?;
    let mut count = QueryBuilder::new("SELECT COUNT(*) FROM posts");
    filters(&mut count, status, term);
    let total = count.build_query_scalar().fetch_one(&mut *tx).await?;
    tx.commit().await?;
    Ok((posts, total))
}
