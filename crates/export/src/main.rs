//! monoblog-export: 内容导出（构建时工具）。
//!
//! 读出全部已发布文章（含所属分类、标签）以及全部分类/标签，
//! 写成一份 JSON（默认 `web/src/content/content.json`），
//! 供 `web/` 的 Vite + React 构建管线在构建时消费。
//!
//! 注意：Markdown 在这里**不**渲染——只导出原文，渲染发生在
//! 前端构建时（`web/src/lib/markdown.ts`，remark/rehype 管线）。
//! Markdown 原文是唯一真相源。
//!
//! 用法：
//!   monoblog-export --out web/src/content/content.json
//!   monoblog-export --db /path/to/monoblog.db --out out.json
//!
//! 数据库地址优先级：`--db` > `DATABASE_URL` 环境变量 > `sqlite:monoblog.db`。

use monoblog_core::{db, models::*, posts};
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;

/// 导出文档版本号。前端按此版本号校验兼容性。
const EXPORT_VERSION: u32 = 1;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportDoc {
    version: u32,
    generated_at: String,
    posts: Vec<ExportPost>,
    categories: Vec<ExportCategory>,
    tags: Vec<ExportTag>,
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

    let published = posts::list_published(&pool).await?;
    let categories: Vec<Category> =
        sqlx::query_as("SELECT * FROM categories ORDER BY sort_order, id")
            .fetch_all(&pool)
            .await?;
    let tags: Vec<Tag> = sqlx::query_as("SELECT * FROM tags ORDER BY id")
        .fetch_all(&pool)
        .await?;
    let links: Vec<(i64, i64)> = sqlx::query_as("SELECT post_id, tag_id FROM post_tags")
        .fetch_all(&pool)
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
            }
        })
        .collect();

    let doc = ExportDoc {
        version: EXPORT_VERSION,
        generated_at: monoblog_core::utc_now_iso(),
        posts: posts_out,
        categories: categories.iter().map(to_export_category).collect(),
        tags: tags.iter().map(to_export_tag).collect(),
    };

    if let Some(parent) = out.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&out, serde_json::to_string_pretty(&doc)?)?;
    println!(
        "export done: {} posts, {} categories, {} tags -> {}",
        doc.posts.len(),
        doc.categories.len(),
        doc.tags.len(),
        out.display()
    );
    Ok(())
}
