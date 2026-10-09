//! 私有存储配置：数据库记录整体优先于兼容的 S3 环境变量。

mod model;
pub use model::{S3SettingsInput, S3SettingsView, StoredS3Settings};

use crate::{s3::S3Config, Error};
use sqlx::SqlitePool;

const SETTINGS_KEY: &str = "storage:s3";

pub async fn load_saved(pool: &SqlitePool) -> Result<Option<StoredS3Settings>, Error> {
    let value: Option<String> = sqlx::query_scalar("SELECT value FROM settings WHERE key = ?")
        .bind(SETTINGS_KEY)
        .fetch_optional(pool)
        .await?;
    value
        .map(|value| StoredS3Settings::decode(&value))
        .transpose()
}

pub async fn get(pool: &SqlitePool) -> Result<S3SettingsView, Error> {
    if let Some(saved) = load_saved(pool).await? {
        return Ok(saved.view("database"));
    }
    let settings = StoredS3Settings::from_env();
    // 非空 URL 必须先验证，避免向后台回显 URL 内嵌的凭证。
    settings.validate_fields()?;
    let source = if settings.has_environment() {
        "environment"
    } else {
        "none"
    };
    Ok(settings.view(source))
}

pub async fn save(pool: &SqlitePool, input: &S3SettingsInput) -> Result<S3SettingsView, Error> {
    // 读取旧凭证和写入新配置必须串行，空密钥的保留语义不能丢失并发修改。
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let value: Option<String> = sqlx::query_scalar("SELECT value FROM settings WHERE key = ?")
        .bind(SETTINGS_KEY)
        .fetch_optional(&mut *tx)
        .await?;
    let previous = value
        .map(|value| StoredS3Settings::decode(&value))
        .transpose()?
        .unwrap_or_else(StoredS3Settings::from_env);
    let settings = StoredS3Settings::merge(input, previous)?;
    sqlx::query(
        "INSERT INTO settings(key, value) VALUES(?, ?) \
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .bind(SETTINGS_KEY)
    .bind(settings.encode()?)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(settings.view("database"))
}

/// `None` 表示本地存储。显式启用但非法的 S3 配置始终返回错误。
pub async fn upload_config(pool: &SqlitePool) -> Result<Option<S3Config>, Error> {
    if let Some(saved) = load_saved(pool).await? {
        return if saved.enabled {
            saved.to_config().map(Some)
        } else {
            Ok(None)
        };
    }
    match std::env::var("S3_BUCKET") {
        Ok(bucket) if !bucket.trim().is_empty() => S3Config::from_env().map(Some),
        Err(std::env::VarError::NotUnicode(_)) => {
            Err(Error::S3NotConfigured("invalid S3_BUCKET".into()))
        }
        _ => Ok(None),
    }
}

#[cfg(test)]
mod tests;
