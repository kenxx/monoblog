//! 导航页的完整顺序在同一写事务中校验和保存。

use crate::{models::Post, utc_now_iso, Error};
use sqlx::SqlitePool;
use std::collections::HashSet;

/// 包括草稿在内，必须提交所有导航页且每个正整数 ID 恰好出现一次。
/// 在取得写锁后读取集合，避免校验和写入之间新增/删除页面导致部分排序。
pub async fn reorder_pages(pool: &SqlitePool, ids: &[i64]) -> Result<Vec<Post>, Error> {
    let submitted: HashSet<_> = ids.iter().copied().collect();
    if ids.iter().any(|id| *id <= 0) || submitted.len() != ids.len() {
        return Err(Error::InvalidInput(
            "page ids must be unique positive integers".into(),
        ));
    }
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let current: Vec<i64> = sqlx::query_scalar("SELECT id FROM posts WHERE is_page = 1")
        .fetch_all(&mut *tx)
        .await?;
    if current.len() != ids.len() || current.iter().any(|id| !submitted.contains(id)) {
        return Err(Error::InvalidInput(
            "order must contain every current navigation page exactly once; reload and retry"
                .into(),
        ));
    }
    let now = utc_now_iso();
    for (position, id) in ids.iter().enumerate() {
        let position = i64::try_from(position)
            .map_err(|_| Error::InvalidInput("too many navigation pages".into()))?;
        sqlx::query(
            "UPDATE posts SET nav_order = ?, updated_at = ? WHERE id = ? AND nav_order != ?",
        )
        .bind(position)
        .bind(&now)
        .bind(id)
        .bind(position)
        .execute(&mut *tx)
        .await?;
    }
    let pages =
        sqlx::query_as::<_, Post>("SELECT * FROM posts WHERE is_page = 1 ORDER BY nav_order, id")
            .fetch_all(&mut *tx)
            .await?;
    tx.commit().await?;
    Ok(pages)
}
