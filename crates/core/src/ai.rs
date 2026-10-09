//! 私有 AI 模型配置；凭证只保存到数据库并通过显式 IPC 配置交给运行器。

mod model;
pub use model::{AiProvider, AiSettingsInput, AiSettingsView, StoredAiSettings};

use crate::Error;
use sqlx::SqlitePool;

const SETTINGS_KEY: &str = "ai:model";

pub async fn load(pool: &SqlitePool) -> Result<StoredAiSettings, Error> {
    let value: Option<String> = sqlx::query_scalar("SELECT value FROM settings WHERE key = ?")
        .bind(SETTINGS_KEY)
        .fetch_optional(pool)
        .await?;
    value
        .map(|value| StoredAiSettings::decode(&value))
        .transpose()
        .map(Option::unwrap_or_default)
}

pub async fn get(pool: &SqlitePool) -> Result<AiSettingsView, Error> {
    Ok(load(pool).await?.view())
}

pub async fn save(pool: &SqlitePool, input: &AiSettingsInput) -> Result<AiSettingsView, Error> {
    // 保留空密钥与写入配置属于同一次事务，避免并发保存丢掉刚更新的密钥。
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let value: Option<String> = sqlx::query_scalar("SELECT value FROM settings WHERE key = ?")
        .bind(SETTINGS_KEY)
        .fetch_optional(&mut *tx)
        .await?;
    let previous = value
        .map(|value| StoredAiSettings::decode(&value))
        .transpose()?
        .unwrap_or_default();
    let settings = StoredAiSettings::merge(input, previous)?;
    sqlx::query(
        "INSERT INTO settings(key, value) VALUES(?, ?) \
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .bind(SETTINGS_KEY)
    .bind(settings.encode()?)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(settings.view())
}

#[cfg(test)]
mod tests;
