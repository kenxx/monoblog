//! 图床登记：文章写作素材（图片 / 附件）直传 S3 后的元数据登记。
//!
//! 与 photos 分开：media 是写作素材，photos 是相册作品（计划书第 5 章）。

use crate::models::{Media, NewMedia};
use crate::{utc_now_iso, Error};
use sqlx::SqlitePool;

/// 合法的 kind：image（图片）/ file（附件）。
pub fn valid_kind(kind: &str) -> bool {
    matches!(kind, "image" | "file")
}

/// 图片和附件可使用 HTTP(S) 绝对地址或站内相对地址。
/// 拒绝浏览器可能解释为脚本、内联文档或跨站地址的输入。
pub fn valid_url(value: &str) -> bool {
    if value.is_empty()
        || value.starts_with("//")
        || value.contains('\\')
        || value.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return false;
    }
    match url::Url::parse(value) {
        Ok(url) => {
            matches!(url.scheme(), "http" | "https")
                && value
                    .split_once("://")
                    .is_some_and(|(scheme, _)| scheme.eq_ignore_ascii_case(url.scheme()))
                && url.host_str().is_some()
                && url.username().is_empty()
                && url.password().is_none()
        }
        Err(url::ParseError::RelativeUrlWithoutBase) => {
            let base = url::Url::parse("https://monoblog.invalid/").expect("fixed valid URL");
            base.join(value)
                .is_ok_and(|url| url.origin() == base.origin())
        }
        Err(_) => false,
    }
}

/// 登记一条图床记录。
pub async fn register_media(pool: &SqlitePool, input: &NewMedia) -> Result<Media, Error> {
    let s3_key = input.key.trim();
    if s3_key.is_empty() {
        return Err(Error::InvalidInput("key must not be empty".into()));
    }
    let url = input.url.trim();
    if !valid_url(url) {
        return Err(Error::InvalidInput(
            "url must be HTTP(S) or a safe relative URL".into(),
        ));
    }
    let kind = input.kind.clone().unwrap_or_else(|| "image".into());
    if !valid_kind(&kind) {
        return Err(Error::InvalidInput("kind must be image|file".into()));
    }
    let size = input.size.unwrap_or(0);
    if size < 0 {
        return Err(Error::InvalidInput("size must be >= 0".into()));
    }

    let now = utc_now_iso();
    let result = sqlx::query(
        "INSERT INTO media (s3_key, url, kind, size, created_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(s3_key)
    .bind(url)
    .bind(&kind)
    .bind(size)
    .bind(&now)
    .execute(pool)
    .await?;
    get_media(pool, result.last_insert_rowid())
        .await?
        .ok_or(Error::InvalidInput("media vanished after insert".into()))
}

/// 按 id 取图床记录。
pub async fn get_media(pool: &SqlitePool, id: i64) -> Result<Option<Media>, Error> {
    let m = sqlx::query_as::<_, Media>("SELECT * FROM media WHERE id = ?")
        .bind(id)
        .fetch_optional(pool)
        .await?;
    Ok(m)
}

/// 图床记录列表（后台用），按 id 倒序。
pub async fn list_media(
    pool: &SqlitePool,
    limit: i64,
    offset: i64,
) -> Result<(Vec<Media>, i64), Error> {
    let limit = limit.clamp(1, 100);
    let offset = offset.max(0);
    let items = sqlx::query_as::<_, Media>("SELECT * FROM media ORDER BY id DESC LIMIT ? OFFSET ?")
        .bind(limit)
        .bind(offset)
        .fetch_all(pool)
        .await?;
    let total: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM media")
        .fetch_one(pool)
        .await?;
    Ok((items, total))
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
    async fn register_and_list() {
        let (pool, _dir) = test_pool().await;
        let m = register_media(
            &pool,
            &NewMedia {
                key: "media/2026/10/ab12-pic.png".into(),
                url: "https://cdn.example/media/2026/10/ab12-pic.png".into(),
                kind: Some("image".into()),
                size: Some(12345),
            },
        )
        .await
        .unwrap();
        assert_eq!(m.kind, "image");
        assert_eq!(m.size, 12345);

        // kind 非法 / key 为空报错
        assert!(matches!(
            register_media(
                &pool,
                &NewMedia {
                    key: "k".into(),
                    url: "u".into(),
                    kind: Some("video".into()),
                    size: None
                }
            )
            .await,
            Err(Error::InvalidInput(_))
        ));
        assert!(matches!(
            register_media(
                &pool,
                &NewMedia {
                    key: " ".into(),
                    url: "u".into(),
                    kind: None,
                    size: None
                }
            )
            .await,
            Err(Error::InvalidInput(_))
        ));

        let (items, total) = list_media(&pool, 20, 0).await.unwrap();
        assert_eq!(total, 1);
        assert_eq!(items[0].id, m.id);

        for url in [
            "javascript:alert(1)",
            "data:text/html,hello",
            "//evil.example/file",
        ] {
            assert!(matches!(
                register_media(
                    &pool,
                    &NewMedia {
                        key: "unsafe".into(),
                        url: url.into(),
                        kind: None,
                        size: None
                    }
                )
                .await,
                Err(Error::InvalidInput(_))
            ));
        }
    }

    #[test]
    fn media_urls_reject_active_content_and_ambiguous_external_addresses() {
        for url in [
            "https://cdn.example/image.png",
            "http://cdn.example/file.pdf",
            "/media/image.png",
            "media/image.png",
            "./image.png",
        ] {
            assert!(valid_url(url), "{url}");
        }
        for url in [
            "",
            "javascript:alert(1)",
            "data:text/html,<script>alert(1)</script>",
            "//evil.example/image.png",
            "/\\evil.example/image.png",
            "http:\\evil.example/image.png",
            "https://user:pass@cdn.example/image.png",
            "java\nscript:alert(1)",
            "https://cdn.example/a b.png",
            "ftp://cdn.example/image.png",
        ] {
            assert!(!valid_url(url), "{url}");
        }
    }
}
