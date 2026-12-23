//! 文章与标签关联：查询与事务内替换。

use crate::models::Tag;
use crate::Error;
use sqlx::{SqliteConnection, SqlitePool};

/// 替换式设置文章标签：在事务内先清后插（去重）。
pub async fn set_post_tags(pool: &SqlitePool, post_id: i64, tag_ids: &[i64]) -> Result<(), Error> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    set_post_tags_in_transaction(&mut tx, post_id, tag_ids).await?;
    tx.commit().await?;
    Ok(())
}

pub(super) async fn set_post_tags_in_transaction(
    conn: &mut SqliteConnection,
    post_id: i64,
    tag_ids: &[i64],
) -> Result<(), Error> {
    let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM posts WHERE id = ?)")
        .bind(post_id)
        .fetch_one(&mut *conn)
        .await?;
    if !exists {
        return Err(Error::InvalidInput(format!("post {post_id} not found")));
    }
    for tid in tag_ids {
        let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM tags WHERE id = ?)")
            .bind(tid)
            .fetch_one(&mut *conn)
            .await?;
        if !exists {
            return Err(Error::InvalidInput(format!("tag {tid} not found")));
        }
    }
    sqlx::query("DELETE FROM post_tags WHERE post_id = ?")
        .bind(post_id)
        .execute(&mut *conn)
        .await?;
    let mut seen = std::collections::HashSet::new();
    for tid in tag_ids {
        if seen.insert(*tid) {
            sqlx::query("INSERT INTO post_tags (post_id, tag_id) VALUES (?, ?)")
                .bind(post_id)
                .bind(tid)
                .execute(&mut *conn)
                .await?;
        }
    }
    Ok(())
}

/// 取一篇文章的标签（按 tag id 排序）。
pub async fn tags_for_post(pool: &SqlitePool, post_id: i64) -> Result<Vec<Tag>, Error> {
    let mut conn = pool.acquire().await?;
    tags_for_post_on(&mut conn, post_id).await
}

pub(super) async fn tags_for_post_on(
    conn: &mut SqliteConnection,
    post_id: i64,
) -> Result<Vec<Tag>, Error> {
    let tags = sqlx::query_as::<_, Tag>(
        "SELECT t.* FROM tags t JOIN post_tags pt ON pt.tag_id = t.id
         WHERE pt.post_id = ? ORDER BY t.id",
    )
    .bind(post_id)
    .fetch_all(conn)
    .await?;
    Ok(tags)
}
