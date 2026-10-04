//! 站点设置：key-value 读写。迁移 0002 已预置默认值。

use crate::models::Setting;
use crate::Error;
use sqlx::SqlitePool;
use std::collections::HashMap;

/// 读一个设置；不存在返回 None。
pub async fn get_setting(pool: &SqlitePool, key: &str) -> Result<Option<String>, Error> {
    let v: Option<String> = sqlx::query_scalar("SELECT value FROM settings WHERE key = ?")
        .bind(key)
        .fetch_optional(pool)
        .await?;
    Ok(v)
}

/// 批量读设置（缺失的 key 不出现在结果里）。
pub async fn get_many(
    pool: &SqlitePool,
    keys: &[&str],
) -> Result<HashMap<String, String>, Error> {
    if keys.is_empty() {
        return Ok(HashMap::new());
    }
    let placeholders = keys.iter().map(|_| "?").collect::<Vec<_>>().join(",");
    let sql = format!("SELECT key, value FROM settings WHERE key IN ({placeholders})");
    let mut q = sqlx::query_as::<_, Setting>(&sql);
    for k in keys {
        q = q.bind(k);
    }
    let rows = q.fetch_all(pool).await?;
    Ok(rows.into_iter().map(|s| (s.key, s.value)).collect())
}

/// 读全部设置。
pub async fn get_all(pool: &SqlitePool) -> Result<Vec<Setting>, Error> {
    let rows = sqlx::query_as::<_, Setting>("SELECT key, value FROM settings ORDER BY key")
        .fetch_all(pool)
        .await?;
    Ok(rows)
}

/// 写一个设置（存在则覆盖）。
pub async fn set_setting(pool: &SqlitePool, key: &str, value: &str) -> Result<(), Error> {
    if key.trim().is_empty() {
        return Err(Error::InvalidInput("setting key must not be empty".into()));
    }
    sqlx::query(
        "INSERT INTO settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .bind(key)
    .bind(value)
    .execute(pool)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    async fn test_pool() -> (SqlitePool, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let url = format!("sqlite:{}/test.db", dir.path().display());
        let pool = db::connect(&url).await.unwrap();
        (pool, dir)
    }

    #[tokio::test]
    async fn presets_and_rw() {
        let (pool, _dir) = test_pool().await;
        // 迁移预置的默认值
        assert_eq!(
            get_setting(&pool, "site_title").await.unwrap().as_deref(),
            Some("monoblog")
        );
        assert_eq!(
            get_setting(&pool, "comments_default").await.unwrap().as_deref(),
            Some("0")
        );
        assert_eq!(
            get_setting(&pool, "posts_per_page").await.unwrap().as_deref(),
            Some("10")
        );
        assert_eq!(get_setting(&pool, "nope").await.unwrap(), None);

        set_setting(&pool, "site_title", "我的博客").await.unwrap();
        assert_eq!(
            get_setting(&pool, "site_title").await.unwrap().as_deref(),
            Some("我的博客")
        );

        let many = get_many(&pool, &["site_title", "cdn_url", "nope"]).await.unwrap();
        assert_eq!(many.len(), 2);
        assert_eq!(many["cdn_url"], "");
    }
}
