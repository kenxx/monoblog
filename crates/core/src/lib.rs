//! monoblog-core: 数据模型、SQLite 访问、Markdown 渲染。
//!
//! 约定（来自计划书第 5 章）：
//! - 只按 SQLite 写普通 SQL，不做跨库抽象层；
//! - 时间一律存 UTC ISO8601 文本，时间计算放在 Rust 侧；
//! - 主键用自增整数（单库单人，无跨库合并需求）；
//! - 硬删除；会话只存 SHA-256。

pub mod ai;
pub mod albums;
pub mod article_gallery;
pub mod auth;
pub mod categories;
mod clock;
pub mod comments;
pub mod db;
pub mod markdown;
pub mod media;
pub mod models;
pub mod posts;
pub mod publication;
pub mod s3;
pub mod settings;
pub mod slug;
pub mod storage;
pub mod tags;

#[cfg(test)]
mod test_support;

/// 当前 UTC 时间的 ISO8601 文本（`2026-10-04T05:30:00Z`），入库统一用它。
pub fn utc_now_iso() -> String {
    clock::now_iso()
}

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("database error: {0}")]
    Db(#[from] sqlx::Error),
    #[error("migrate error: {0}")]
    Migrate(#[from] sqlx::migrate::MigrateError),
    #[error("invalid input: {0}")]
    InvalidInput(String),
    #[error("the article has changed; reload before retrying")]
    PostRevisionConflict,
    #[error("auth error: {0}")]
    Auth(String),
    /// 触发限频（API 层转 429）。
    #[error("rate limited: {0}")]
    RateLimited(String),
    /// S3 未配置（API 层转 503，附带明确原因）。
    #[error("s3 not configured: {0}")]
    S3NotConfigured(String),
}
