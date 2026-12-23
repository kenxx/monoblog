//! 公开站版本标识及共享部署目录解析。

use sha2::{Digest, Sha256};
use std::path::PathBuf;

pub const PENDING_JOURNAL: &str = ".publication-pending.json";

pub fn remote_destination_fingerprint(parts: [&str; 3]) -> String {
    let mut hash = Sha256::new();
    for part in parts {
        hash.update((part.len() as u64).to_be_bytes());
        hash.update(part.as_bytes());
    }
    hex::encode(hash.finalize())
}

pub async fn revision(connection: &mut sqlx::SqliteConnection) -> Result<String, sqlx::Error> {
    sqlx::query_scalar("SELECT revision FROM publication_revision WHERE singleton = 1")
        .fetch_one(connection)
        .await
}

pub fn default_web_dir() -> PathBuf {
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.extend([dir.join("web"), dir.join("../web"), dir.join("../../web")]);
        }
    }
    candidates.push(PathBuf::from("web"));
    candidates
        .into_iter()
        .find(|path| path.is_dir())
        .unwrap_or_else(|| PathBuf::from("web"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{db, settings};

    #[tokio::test]
    async fn publication_revision_tracks_only_public_content_and_rolls_back() {
        let temp = tempfile::tempdir().unwrap();
        let url = format!("sqlite:{}/test.db", temp.path().display());
        let pool = db::connect(&url).await.unwrap();
        let mut conn = pool.acquire().await.unwrap();
        let before = revision(&mut conn).await.unwrap();
        settings::set_setting(&pool, "build:last", "private")
            .await
            .unwrap();
        sqlx::query("INSERT INTO posts(slug,title,created_at,updated_at) VALUES ('draft','Draft','now','now')")
            .execute(&pool).await.unwrap();
        assert_eq!(revision(&mut conn).await.unwrap(), before);
        let mut tx = pool.begin().await.unwrap();
        sqlx::query("UPDATE posts SET status='published' WHERE slug='draft'")
            .execute(&mut *tx)
            .await
            .unwrap();
        assert_ne!(revision(&mut tx).await.unwrap(), before);
        assert_eq!(revision(&mut conn).await.unwrap(), before);
        tx.rollback().await.unwrap();
        assert_eq!(revision(&mut conn).await.unwrap(), before);
        settings::set_setting(&pool, "site_title", "Published change")
            .await
            .unwrap();
        assert_ne!(revision(&mut conn).await.unwrap(), before);
    }
}
