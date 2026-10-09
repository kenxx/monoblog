//! 后台文章相册的数据快照；图片解析留给共享前端 Markdown 层。

use crate::Error;
use serde::Serialize;
use sqlx::SqlitePool;
use std::collections::HashMap;

pub const DEFAULT_NAME: &str = "文章相册";
pub const DEFAULT_DESCRIPTION: &str = "自动收集已发布文章的封面与正文图片，点击图片可阅读原文。";

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ArticleGalleryPost {
    pub id: i64,
    pub slug: String,
    pub title: String,
    pub content_md: String,
    pub cover_url: Option<String>,
    pub published_at: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ArticleGallery {
    pub name: String,
    pub description: String,
    pub enabled: bool,
    pub posts: Vec<ArticleGalleryPost>,
}

/// 读取配置与已发布普通文章，公开开关不限制管理员预览。
/// 全部查询使用一个读事务，避免配置和文章来自不同数据库快照。
pub async fn get(pool: &SqlitePool) -> Result<ArticleGallery, Error> {
    let mut tx = pool.begin().await?;
    let config: HashMap<String, String> = sqlx::query_as::<_, (String, String)>(
        "SELECT key, value FROM settings
         WHERE key IN ('article_gallery_name', 'article_gallery_description',
                       'article_gallery_enabled')",
    )
    .fetch_all(&mut *tx)
    .await?
    .into_iter()
    .collect();
    let posts = sqlx::query_as(
        "SELECT id, slug, title, content_md, cover_url, published_at
         FROM posts WHERE status = 'published' AND is_page = 0
         ORDER BY published_at DESC, id DESC",
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(ArticleGallery {
        name: config
            .get("article_gallery_name")
            .cloned()
            .unwrap_or_else(|| DEFAULT_NAME.into()),
        description: config
            .get("article_gallery_description")
            .cloned()
            .unwrap_or_else(|| DEFAULT_DESCRIPTION.into()),
        enabled: config
            .get("article_gallery_enabled")
            .is_some_and(|value| value == "1"),
        posts,
    })
}

#[cfg(test)]
mod tests;
