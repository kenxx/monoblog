//! 文章相册默认配置、迁移兼容与来源文章范围。

use super::*;
use crate::{db, models::NewPost, posts, settings};
use serde_json::json;

async fn test_pool() -> (SqlitePool, tempfile::TempDir) {
    let directory = tempfile::tempdir().unwrap();
    let pool = db::connect(&format!("sqlite:{}/test.db", directory.path().display()))
        .await
        .unwrap();
    (pool, directory)
}

#[tokio::test]
async fn article_gallery_metadata_migration_backfills_old_databases_without_overwriting_values() {
    let (mut pool, directory) = test_pool().await;
    let url = format!("sqlite:{}/test.db", directory.path().display());
    let defaults = get(&pool).await.unwrap();
    assert_eq!(defaults.name, DEFAULT_NAME);
    assert_eq!(defaults.description, DEFAULT_DESCRIPTION);
    assert!(!defaults.enabled);
    assert!(defaults.posts.is_empty());

    settings::set_setting(&pool, "article_gallery_name", "旧库相册")
        .await
        .unwrap();
    settings::set_setting(&pool, "article_gallery_description", "旧库说明")
        .await
        .unwrap();
    // 0006 只添加设置：移除迁移记录即可还原具有显式值的旧版本数据库。
    sqlx::query("DELETE FROM _sqlx_migrations WHERE version = 6")
        .execute(&pool)
        .await
        .unwrap();
    pool.close().await;
    pool = db::connect_existing(&url).await.unwrap();
    let preserved = get(&pool).await.unwrap();
    assert_eq!(preserved.name, "旧库相册");
    assert_eq!(preserved.description, "旧库说明");

    sqlx::query(
        "DELETE FROM settings WHERE key IN ('article_gallery_name', 'article_gallery_description')",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("DELETE FROM _sqlx_migrations WHERE version = 6")
        .execute(&pool)
        .await
        .unwrap();
    pool.close().await;
    pool = db::connect_existing(&url).await.unwrap();
    let backfilled = get(&pool).await.unwrap();
    assert_eq!(backfilled.name, DEFAULT_NAME);
    assert_eq!(backfilled.description, DEFAULT_DESCRIPTION);
}

#[tokio::test]
async fn article_gallery_missing_metadata_defaults_and_explicit_configuration_are_readable() {
    let (pool, _directory) = test_pool().await;
    sqlx::query("DELETE FROM settings WHERE key IN ('article_gallery_name', 'article_gallery_description', 'article_gallery_enabled')")
        .execute(&pool).await.unwrap();
    let missing = get(&pool).await.unwrap();
    assert_eq!(missing.name, DEFAULT_NAME);
    assert_eq!(missing.description, DEFAULT_DESCRIPTION);
    assert!(!missing.enabled);
    settings::set_setting(&pool, "article_gallery_name", "我的照片")
        .await
        .unwrap();
    settings::set_setting(&pool, "article_gallery_description", "")
        .await
        .unwrap();
    for (value, enabled) in [("1", true), ("0", false), ("legacy-invalid", false)] {
        settings::set_setting(&pool, "article_gallery_enabled", value)
            .await
            .unwrap();
        let configured = get(&pool).await.unwrap();
        assert_eq!(configured.name, "我的照片");
        assert_eq!(configured.description, "");
        assert_eq!(configured.enabled, enabled);
    }
}

#[tokio::test]
async fn article_gallery_sources_exclude_drafts_pages_and_withdrawals_and_keep_raw_markdown() {
    let (pool, _directory) = test_pool().await;
    let body = "<metadata>\ntitle: retained\n</metadata>\n\n![照片](/uploads/body.png)";
    let mut published = Vec::new();
    for (title, status, is_page, date) in [
        ("older", "published", false, "2026-10-01T00:00:00Z"),
        (
            "same date earlier id",
            "published",
            false,
            "2026-10-02T00:00:00Z",
        ),
        (
            "same date later id",
            "published",
            false,
            "2026-10-02T00:00:00Z",
        ),
        ("private draft", "draft", false, "2026-10-03T00:00:00Z"),
        ("navigation page", "published", true, "2026-10-03T00:00:00Z"),
        ("withdrawn", "published", false, "2026-10-03T00:00:00Z"),
    ] {
        let input: NewPost = serde_json::from_value(json!({
            "title": title, "status": status, "is_page": is_page,
            "content_md": body, "cover_url": "/uploads/cover.png",
        }))
        .unwrap();
        let post = posts::create_post(&pool, &input).await.unwrap();
        sqlx::query("UPDATE posts SET published_at = ? WHERE id = ?")
            .bind(date)
            .bind(post.id)
            .execute(&pool)
            .await
            .unwrap();
        if title == "withdrawn" {
            posts::unpublish_post(&pool, post.id).await.unwrap();
        } else if status == "published" && !is_page {
            published.push(post.id);
        }
    }
    let preview = get(&pool).await.unwrap();
    assert!(!preview.enabled); // 管理员预览不受公开开关影响。
    published.reverse();
    assert_eq!(
        preview.posts.iter().map(|post| post.id).collect::<Vec<_>>(),
        published
    );
    for post in preview.posts {
        assert_eq!(post.content_md, body);
        assert_eq!(post.cover_url.as_deref(), Some("/uploads/cover.png"));
        assert!(post.published_at.is_some());
    }
}
