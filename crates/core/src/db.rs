//! SQLite 连接与迁移。

use crate::Error;
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::SqlitePool;
use std::str::FromStr;
use std::time::Duration;

/// 编译期嵌入 `crates/core/migrations/` 下的全部迁移脚本。
static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("./migrations");

/// 连接数据库（文件不存在则创建），开启 WAL，跑完迁移。
pub async fn connect(database_url: &str) -> Result<SqlitePool, Error> {
    let options = SqliteConnectOptions::from_str(database_url)?
        .create_if_missing(true)
        .busy_timeout(Duration::from_secs(5));

    let pool = SqlitePoolOptions::new()
        .max_connections(5)
        .connect_with(options)
        .await?;

    // WAL 持久化在库文件上，执行一次即可；保证后台读写不互相阻塞。
    sqlx::query("PRAGMA journal_mode=WAL;")
        .execute(&pool)
        .await?;

    MIGRATOR.run(&pool).await?;
    Ok(pool)
}
