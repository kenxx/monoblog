//! monoblog-export: 内容导出（构建时工具）。
//!
//! 读出全部已发布内容（文章、导航页、分类、标签、相册）与站点设置，
//! 写成一份 JSON（默认 `web/src/content/content.json`），
//! 供 `web/` 的构建管线在构建时消费。
//!
//! 注意：
//! - Markdown 在这里**不**渲染——只导出原文，渲染发生在前端构建时。
//!   Markdown 原文是唯一真相源。
//! - 评论**不**进导出（评论走动态 API，见计划书第 9 章）。
//!
//! 用法：
//!   monoblog-export --out web/src/content/content.json
//!   monoblog-export --db /path/to/monoblog.db --out out.json
//!
//! 数据库地址优先级：`--db` > `DATABASE_URL` 环境变量 > `sqlite:monoblog.db`。

use monoblog_core::{albums, db, models::*, posts, settings};
use serde::Serialize;
use sqlx::SqlitePool;
use std::collections::HashMap;
use std::path::PathBuf;

/// 导出文档版本号。前端按此版本号校验兼容性。
const EXPORT_VERSION: u32 = 2;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportDoc {
    version: u32,
    generated_at: String,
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
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportPost {
    id: i64,
    slug: String,
    title: String,
    summary: String,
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
    let all_settings = settings::get_all(pool).await?;
    let sm: HashMap<&str, &str> = all_settings
        .iter()
        .map(|s| (s.key.as_str(), s.value.as_str()))
        .collect();
    let get = |k: &str, default: &str| sm.get(k).copied().unwrap_or(default).to_string();
    let site = ExportSite {
        title: get("site_title", "monoblog"),
        subtitle: get("site_subtitle", ""),
        cdn_url: get("cdn_url", ""),
        posts_per_page: get("posts_per_page", "10").parse().unwrap_or(10),
        comments_default: get("comments_default", "0") == "1",
    };

    let published = posts::list_published(pool).await?;
    let pages = posts::list_pages(pool, true).await?;
    let categories: Vec<Category> =
        sqlx::query_as("SELECT * FROM categories ORDER BY sort_order, id")
            .fetch_all(pool)
            .await?;
    let tags: Vec<Tag> = sqlx::query_as("SELECT * FROM tags ORDER BY id")
        .fetch_all(pool)
        .await?;
    let links: Vec<(i64, i64)> = sqlx::query_as("SELECT post_id, tag_id FROM post_tags")
        .fetch_all(pool)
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
    for a in albums::list_albums(pool).await? {
        let photos = albums::list_photos(pool, a.id).await?;
        // 封面：cover_photo_id 指定的照片；没有则取排序第一张；都没有则 null。
        let cover_url = a
            .cover_photo_id
            .and_then(|cid| photos.iter().find(|p| p.id == cid))
            .or_else(|| photos.first())
            .map(|p| p.url.clone());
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
                    caption: p.caption,
                    taken_at: p.taken_at,
                    sort_order: p.sort_order,
                })
                .collect(),
        });
    }

    Ok(ExportDoc {
        version: EXPORT_VERSION,
        generated_at: monoblog_core::utc_now_iso(),
        site,
        posts: posts_out,
        pages: pages_out,
        categories: categories.iter().map(to_export_category).collect(),
        tags: tags.iter().map(to_export_tag).collect(),
        albums: albums_out,
    })
}

fn parse_args() -> (String, PathBuf) {
    let mut db_url: Option<String> = None;
    let mut out = PathBuf::from("src/content/content.json");
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        match a.as_str() {
            "--db" => {
                if let Some(v) = args.next() {
                    db_url = Some(v);
                }
            }
            "--out" => {
                if let Some(v) = args.next() {
                    out = PathBuf::from(v);
                }
            }
            _ => {}
        }
    }
    let db_url = db_url
        .or_else(|| std::env::var("DATABASE_URL").ok())
        .unwrap_or_else(|| "sqlite:monoblog.db".to_string());
    // 允许传裸路径，自动补 sqlite: 前缀。
    let db_url = if db_url.contains("://") {
        db_url
    } else {
        format!("sqlite:{db_url}")
    };
    (db_url, out)
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let (db_url, out) = parse_args();
    let pool = db::connect(&db_url).await?;

    let doc = build_export_doc(&pool).await?;
    let n_posts = doc.posts.len();
    let n_pages = doc.pages.len();
    let n_categories = doc.categories.len();
    let n_tags = doc.tags.len();
    let n_albums = doc.albums.len();

    if let Some(parent) = out.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&out, serde_json::to_string_pretty(&doc)?)?;
    println!(
        "export done (v{EXPORT_VERSION}): {n_posts} posts, {n_pages} pages, \
         {n_categories} categories, {n_tags} tags, {n_albums} albums -> {}",
        out.display()
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use monoblog_core::{categories, comments, tags};

    async fn test_pool() -> (SqlitePool, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let url = format!("sqlite:{}/test.db", dir.path().display());
        let pool = db::connect(&url).await.unwrap();
        (pool, dir)
    }

    fn new_post(title: &str) -> NewPost {
        NewPost {
            title: title.into(),
            slug: None,
            content_md: Some("md".into()),
            summary: Some("sum".into()),
            category_id: None,
            status: None,
            tags: None,
            comments_enabled: None,
            is_page: None,
            nav_order: None,
        }
    }

    /// 准备一套完整数据：分类/标签/已发布文章/草稿/导航页/相册+照片/评论。
    async fn seed(pool: &SqlitePool) -> (i64, i64) {
        let cat = categories::create_category(
            pool,
            &NewCategory {
                name: "Tech".into(),
                slug: None,
                description: Some("技术".into()),
                sort_order: Some(1),
            },
        )
        .await
        .unwrap();
        let tag = tags::create_tag(pool, &NewTag { name: "rust".into(), slug: None })
            .await
            .unwrap();

        // 已发布文章（开评论）
        let mut p = new_post("已发布");
        p.status = Some("published".into());
        p.category_id = Some(cat.id);
        p.tags = Some(vec![tag.id]);
        p.comments_enabled = Some(true);
        let published_id = posts::create_post(pool, &p).await.unwrap().id;

        // 草稿（必须被排除）
        let mut d = new_post("草稿");
        d.status = Some("draft".into());
        posts::create_post(pool, &d).await.unwrap();

        // 导航页（已发布）
        let mut page = new_post("关于");
        page.status = Some("published".into());
        page.is_page = Some(true);
        page.nav_order = Some(2);
        posts::create_post(pool, &page).await.unwrap();

        // 未发布的导航页（必须被排除）
        let mut page2 = new_post("隐藏页");
        page2.is_page = Some(true);
        posts::create_post(pool, &page2).await.unwrap();

        // 相册 + 照片 + 封面
        let album = albums::create_album(
            pool,
            &NewAlbum {
                name: "旅行".into(),
                slug: Some("trip".into()),
                description: None,
                sort_order: None,
            },
        )
        .await
        .unwrap();
        let ph1 = albums::create_photo(
            pool,
            album.id,
            &NewPhoto {
                s3_key: "album/trip/1.jpg".into(),
                url: "https://cdn.example/1.jpg".into(),
                thumb_url: Some("https://cdn.example/1t.jpg".into()),
                caption: Some("第一张".into()),
                taken_at: Some("2026-05-01T00:00:00Z".into()),
                sort_order: Some(2),
            },
        )
        .await
        .unwrap();
        albums::create_photo(
            pool,
            album.id,
            &NewPhoto {
                s3_key: "album/trip/2.jpg".into(),
                url: "https://cdn.example/2.jpg".into(),
                thumb_url: None,
                caption: None,
                taken_at: None,
                sort_order: Some(1),
            },
        )
        .await
        .unwrap();
        albums::set_cover(pool, album.id, ph1.id).await.unwrap();

        // 评论（不进导出，但验证存在）
        comments::submit_comment(
            pool,
            published_id,
            &NewComment {
                author_name: "访客".into(),
                author_email: None,
                content: "好".into(),
            },
            "1.2.3.4",
        )
        .await
        .unwrap();

        (published_id, tag.id)
    }

    fn to_value(doc: &ExportDoc) -> serde_json::Value {
        serde_json::to_value(doc).unwrap()
    }

    #[tokio::test]
    async fn v2_schema_comments_default_off() {
        let (pool, _dir) = test_pool().await;
        let (published_id, _) = seed(&pool).await;

        let doc = build_export_doc(&pool).await.unwrap();
        let v = to_value(&doc);

        // 顶层结构（camelCase）
        assert_eq!(v["version"], 2);
        assert!(v["generatedAt"].as_str().is_some());
        for key in ["site", "posts", "pages", "categories", "tags", "albums"] {
            assert!(v.get(key).is_some(), "missing {key}");
        }

        // site
        assert_eq!(v["site"]["title"], "monoblog");
        assert_eq!(v["site"]["postsPerPage"], 10);
        assert_eq!(v["site"]["commentsDefault"], false);

        // 文章：只有已发布的那篇；草稿被排除
        let post_list = v["posts"].as_array().unwrap();
        assert_eq!(post_list.len(), 1);
        let p = &post_list[0];
        assert_eq!(p["id"], published_id);
        assert_eq!(p["title"], "已发布");
        assert!(p["contentMd"].as_str().is_some());
        assert!(p["publishedAt"].as_str().is_some());
        // 分类与标签
        assert_eq!(p["category"]["slug"], "tech");
        assert_eq!(p["tags"].as_array().unwrap().len(), 1);
        assert_eq!(p["tags"][0]["slug"], "rust");
        // effective：站点总开关关 → false（即使文章开了）
        assert_eq!(p["commentsEnabled"], false);

        // pages：只有已发布的导航页
        let pages = v["pages"].as_array().unwrap();
        assert_eq!(pages.len(), 1);
        assert_eq!(pages[0]["title"], "关于");
        assert_eq!(pages[0]["navOrder"], 2);
        assert!(pages[0].get("publishedAt").is_none(), "pages 不带 publishedAt");

        // categories / tags
        assert_eq!(v["categories"].as_array().unwrap().len(), 1);
        assert_eq!(v["tags"].as_array().unwrap().len(), 1);

        // albums
        let album_list = v["albums"].as_array().unwrap();
        assert_eq!(album_list.len(), 1);
        let a = &album_list[0];
        assert_eq!(a["slug"], "trip");
        assert_eq!(a["photoCount"], 2);
        assert_eq!(a["coverUrl"], "https://cdn.example/1.jpg");
        let photos = a["photos"].as_array().unwrap();
        assert_eq!(photos.len(), 2);
        // 按 sort_order 排序：sort_order=1 的在前
        assert_eq!(photos[0]["url"], "https://cdn.example/2.jpg");
        assert_eq!(photos[1]["caption"], "第一张");
        assert_eq!(photos[1]["takenAt"], "2026-05-01T00:00:00Z");
        assert_eq!(photos[1]["sortOrder"], 2);

        // 评论不进导出：文档里没有名为 comments 的数组字段
        //（commentsEnabled / commentsDefault 开关字段是允许的）
        let s = serde_json::to_string(&v).unwrap();
        assert!(
            !s.contains("\"comments\":"),
            "comments must not be exported"
        );
    }

    #[tokio::test]
    async fn v2_comments_enabled_effective_when_both_on() {
        let (pool, _dir) = test_pool().await;
        seed(&pool).await;
        settings::set_setting(&pool, "comments_default", "1").await.unwrap();

        let doc = build_export_doc(&pool).await.unwrap();
        let v = to_value(&doc);
        assert_eq!(v["site"]["commentsDefault"], true);
        // 文章开了 + 站点开了 → true
        assert_eq!(v["posts"][0]["commentsEnabled"], true);

        // 文章级关闭 → false
        let pid = v["posts"][0]["id"].as_i64().unwrap();
        posts::update_post(
            &pool,
            pid,
            &PostPatch { comments_enabled: Some(false), ..Default::default() },
        )
        .await
        .unwrap();
        let doc = build_export_doc(&pool).await.unwrap();
        let v = to_value(&doc);
        assert_eq!(v["posts"][0]["commentsEnabled"], false);
    }

    #[tokio::test]
    async fn v2_empty_db_exports_valid_doc() {
        let (pool, _dir) = test_pool().await;
        let doc = build_export_doc(&pool).await.unwrap();
        let v = to_value(&doc);
        assert_eq!(v["version"], 2);
        assert_eq!(v["posts"].as_array().unwrap().len(), 0);
        assert_eq!(v["pages"].as_array().unwrap().len(), 0);
        assert_eq!(v["albums"].as_array().unwrap().len(), 0);
        assert_eq!(v["site"]["title"], "monoblog");
    }
}
