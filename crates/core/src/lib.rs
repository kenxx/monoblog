//! monoblog-core: 数据模型、SQLite 访问、Markdown 渲染。
//!
//! 约定（来自计划书第 5 章）：
//! - 只按 SQLite 写普通 SQL，不做跨库抽象层；
//! - 时间一律存 UTC ISO8601 文本，时间计算放在 Rust 侧；
//! - 主键用自增整数（单库单人，无跨库合并需求）。

pub mod auth;
pub mod db;
pub mod markdown;
pub mod models;
pub mod posts;

/// 当前 UTC 时间的 ISO8601 文本（`2026-10-04T05:30:00Z`），入库统一用它。
pub fn utc_now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("database error: {0}")]
    Db(#[from] sqlx::Error),
    #[error("migrate error: {0}")]
    Migrate(#[from] sqlx::migrate::MigrateError),
    #[error("invalid input: {0}")]
    InvalidInput(String),
    #[error("auth error: {0}")]
    Auth(String),
}
