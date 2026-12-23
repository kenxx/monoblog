//! 可复用的内容快照：读取已发布文章、导航页、分类、标签、相册和站点设置。
//! 所有查询使用同一个读事务；Markdown 保留原文，评论内容不进入快照。

use monoblog_core::article_gallery;
use monoblog_core::models::*;
use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;
use std::collections::HashMap;

/// 导出文档版本号。前端按此版本号校验兼容性。
const EXPORT_VERSION: u32 = 2;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportDoc {
    version: u32,
    generated_at: String,
    #[serde(skip)]
    publication_revision: String,
    site: ExportSite,
    posts: Vec<ExportPost>,
    pages: Vec<ExportPage>,
    categories: Vec<ExportCategory>,
    tags: Vec<ExportTag>,
    albums: Vec<ExportAlbum>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportSite {
    title: String,
    subtitle: String,
    cdn_url: String,
    posts_per_page: i64,
    comments_default: bool,
    article_gallery_enabled: bool,
    article_gallery_name: String,
    article_gallery_description: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportPost {
    id: i64,
    slug: String,
    title: String,
    summary: String,
    cover_url: Option<String>,
    content_md: String,
    category: Option<ExportCategory>,
    tags: Vec<ExportTag>,
    published_at: Option<String>,
    updated_at: String,
    /// 评论是否真正开启 = 站点总开关 && 文章开关。
    comments_enabled: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportPage {
    id: i64,
    slug: String,
    title: String,
    summary: String,
    content_md: String,
    nav_order: i64,
    updated_at: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ExportCategory {
    id: i64,
    name: String,
    slug: String,
    description: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ExportTag {
    id: i64,
    name: String,
    slug: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportAlbum {
    id: i64,
    slug: String,
    name: String,
    description: String,
    cover_url: Option<String>,
    photo_count: usize,
    photos: Vec<ExportPhoto>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportPhoto {
    id: i64,
    url: String,
    thumb_url: String,
    media_type: String,
    original_url: String,
    video_url: String,
    motion_original_url: String,
    duration_ms: Option<i64>,
    caption: String,
    taken_at: Option<String>,
    sort_order: i64,
}

fn to_export_category(c: &Category) -> ExportCategory {
    ExportCategory {
        id: c.id,
        name: c.name.clone(),
        slug: c.slug.clone(),
        description: c.description.clone(),
    }
}

fn to_export_tag(t: &Tag) -> ExportTag {
    ExportTag {
        id: t.id,
        name: t.name.clone(),
        slug: t.slug.clone(),
    }
}

/// 组装导出文档（v2）。
async fn build_export_doc(pool: &SqlitePool) -> anyhow::Result<ExportDoc> {
    // WAL 允许后台继续写入；全部导出查询读取同一个快照。
    let mut tx = pool.begin().await?;
    // 只读取公开站点设置；存储凭证不进入内容导出与 renderer 的数据通道。
    let all_settings: Vec<Setting> = sqlx::query_as(
        "SELECT key, value FROM settings
         WHERE key IN ('site_title', 'site_subtitle', 'cdn_url', 'posts_per_page',
                       'comments_default', 'article_gallery_enabled',
                       'article_gallery_name', 'article_gallery_description')
         ORDER BY key",
    )
    .fetch_all(&mut *tx)
    .await?;
    let sm: HashMap<&str, &str> = all_settings
        .iter()
        .map(|s| (s.key.as_str(), s.value.as_str()))
        .collect();
    let get = |k: &str, default: &str| sm.get(k).copied().unwrap_or(default).to_string();
    let site = ExportSite {
        title: get("site_title", "monoblog"),
        subtitle: get("site_subtitle", ""),
        cdn_url: get("cdn_url", ""),
        posts_per_page: get("posts_per_page", "10")
            .parse::<i64>()
            .ok()
            .filter(|n| (1..=100).contains(n))
            .unwrap_or(10),
        comments_default: get("comments_default", "0") == "1",
        article_gallery_enabled: get("article_gallery_enabled", "0") == "1",
        article_gallery_name: get("article_gallery_name", article_gallery::DEFAULT_NAME),
        article_gallery_description: get(
            "article_gallery_description",
            article_gallery::DEFAULT_DESCRIPTION,
        ),
    };

    let published: Vec<Post> = sqlx::query_as(
        "SELECT * FROM posts WHERE status = 'published' AND is_page = 0 ORDER BY published_at DESC, id DESC",
    ).fetch_all(&mut *tx).await?;
    let pages: Vec<Post> = sqlx::query_as(
        "SELECT * FROM posts WHERE status = 'published' AND is_page = 1 ORDER BY nav_order, id",
    )
    .fetch_all(&mut *tx)
    .await?;
    let categories: Vec<Category> =
        sqlx::query_as("SELECT * FROM categories ORDER BY sort_order, id")
            .fetch_all(&mut *tx)
            .await?;
    let tags: Vec<Tag> = sqlx::query_as("SELECT * FROM tags ORDER BY id")
        .fetch_all(&mut *tx)
        .await?;
    let links: Vec<(i64, i64)> =
        sqlx::query_as("SELECT post_id, tag_id FROM post_tags ORDER BY post_id, tag_id")
            .fetch_all(&mut *tx)
            .await?;

    let cat_map: HashMap<i64, &Category> = categories.iter().map(|c| (c.id, c)).collect();
    let tag_map: HashMap<i64, &Tag> = tags.iter().map(|t| (t.id, t)).collect();
    let mut tags_by_post: HashMap<i64, Vec<ExportTag>> = HashMap::new();
    for (post_id, tag_id) in links {
        if let Some(t) = tag_map.get(&tag_id) {
            tags_by_post
                .entry(post_id)
                .or_default()
                .push(to_export_tag(t));
        }
    }

    let posts_out: Vec<ExportPost> = published
        .into_iter()
        .map(|p| {
            let category = p
                .category_id
                .and_then(|cid| cat_map.get(&cid))
                .map(|c| to_export_category(c));
            // effective 规则：站点总开关 && 文章开关
            let comments_enabled = site.comments_default && p.comments_enabled;
            ExportPost {
                id: p.id,
                slug: p.slug,
                title: p.title,
                summary: p.summary,
                cover_url: p.cover_url,
                content_md: p.content_md,
                category,
                tags: tags_by_post.remove(&p.id).unwrap_or_default(),
                published_at: p.published_at,
                updated_at: p.updated_at,
                comments_enabled,
            }
        })
        .collect();

    let pages_out: Vec<ExportPage> = pages
        .into_iter()
        .map(|p| ExportPage {
            id: p.id,
            slug: p.slug,
            title: p.title,
            summary: p.summary,
            content_md: p.content_md,
            nav_order: p.nav_order,
            updated_at: p.updated_at,
        })
        .collect();

    let mut albums_out = Vec::new();
    let all_albums: Vec<Album> = sqlx::query_as("SELECT * FROM albums ORDER BY sort_order, id")
        .fetch_all(&mut *tx)
        .await?;
    let mut photos_by_album: HashMap<i64, Vec<Photo>> = HashMap::new();
    let photos: Vec<Photo> =
        sqlx::query_as("SELECT * FROM photos ORDER BY album_id, sort_order, id")
            .fetch_all(&mut *tx)
            .await?;
    for photo in photos {
        photos_by_album
            .entry(photo.album_id)
            .or_default()
            .push(photo);
    }
    for a in all_albums {
        let photos = photos_by_album.remove(&a.id).unwrap_or_default();
        // 封面：指定照片或排序首张的静态缩略图；旧数据没有缩略图时用 url。
        let cover_url = a
            .cover_photo_id
            .and_then(|cid| photos.iter().find(|p| p.id == cid))
            .or_else(|| photos.first())
            .map(|p| {
                if p.thumb_url.is_empty() {
                    p.url.clone()
                } else {
                    p.thumb_url.clone()
                }
            });
        albums_out.push(ExportAlbum {
            id: a.id,
            slug: a.slug,
            name: a.name,
            description: a.description,
            cover_url,
            photo_count: photos.len(),
            photos: photos
                .into_iter()
                .map(|p| ExportPhoto {
                    id: p.id,
                    url: p.url,
                    thumb_url: p.thumb_url,
                    media_type: p.media_type,
                    original_url: p.original_url,
                    video_url: p.video_url,
                    motion_original_url: p.motion_original_url,
                    duration_ms: p.duration_ms,
                    caption: p.caption,
                    taken_at: p.taken_at,
                    sort_order: p.sort_order,
                })
                .collect(),
        });
    }

    let publication_revision = monoblog_core::publication::revision(&mut tx).await?;
    tx.commit().await?;
    Ok(ExportDoc {
        version: EXPORT_VERSION,
        generated_at: monoblog_core::utc_now_iso(),
        publication_revision,
        site,
        posts: posts_out,
        pages: pages_out,
        categories: categories.iter().map(to_export_category).collect(),
        tags: tags.iter().map(to_export_tag).collect(),
        albums: albums_out,
    })
}

/// 获取发布器使用的完整 v2 内容快照，返回 UTF-8 JSON。
/// 查询失败时不生成部分结果，错误保留数据库访问的原始原因。
pub async fn snapshot_json(pool: &SqlitePool) -> anyhow::Result<Vec<u8>> {
    let doc = build_export_doc(pool).await?;
    Ok(serde_json::to_vec_pretty(&doc)?)
}

/// 指纹只比较静态站的内容输入，不受导出时间、后台草稿或发布记录影响。
fn version_of(doc: &mut ExportDoc) -> anyhow::Result<String> {
    let timestamp = std::mem::take(&mut doc.generated_at);
    let serialized = serde_json::to_vec(&doc);
    doc.generated_at = timestamp;
    Ok(hex::encode(Sha256::digest(serialized?)))
}

pub async fn content_version(pool: &SqlitePool) -> anyhow::Result<String> {
    version_of(&mut build_export_doc(pool).await?)
}

pub async fn versioned_snapshot_json(pool: &SqlitePool) -> anyhow::Result<(Vec<u8>, String)> {
    let mut doc = build_export_doc(pool).await?;
    let version = version_of(&mut doc)?;
    Ok((serde_json::to_vec_pretty(&doc)?, version))
}

/// 发布版本与文档从同一 SQLite 读取事务获得。
pub async fn publication_snapshot(pool: &SqlitePool) -> anyhow::Result<(Vec<u8>, String, String)> {
    let mut doc = build_export_doc(pool).await?;
    let version = version_of(&mut doc)?;
    Ok((
        serde_json::to_vec_pretty(&doc)?,
        version,
        doc.publication_revision,
    ))
}

/// 接受完整 SQLite URL 或数据库文件路径，不重复添加前缀。
pub fn normalize_db_url(value: String) -> String {
    if value.starts_with("sqlite:") {
        value
    } else {
        format!("sqlite:{value}")
    }
}

#[cfg(test)]
mod media_tests;
#[cfg(test)]
mod tests;
