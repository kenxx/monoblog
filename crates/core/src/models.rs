//! 数据模型（字段按计划书第 5 章）。

use serde::{Deserialize, Serialize};

/// 文章状态：draft（草稿）/ published（已发布）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PostStatus {
    Draft,
    Published,
}

impl PostStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            PostStatus::Draft => "draft",
            PostStatus::Published => "published",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "draft" => Some(PostStatus::Draft),
            "published" => Some(PostStatus::Published),
            _ => None,
        }
    }
}

/// posts 表行。时间字段为 UTC ISO8601 文本。
#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Post {
    pub id: i64,
    pub slug: String,
    pub title: String,
    pub content_md: String,
    pub summary: String,
    pub category_id: Option<i64>,
    pub status: String,
    pub is_page: bool,
    pub nav_order: i64,
    pub comments_enabled: bool,
    pub published_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

impl Post {
    pub fn status_enum(&self) -> Option<PostStatus> {
        PostStatus::parse(&self.status)
    }
}

/// categories 表行。
#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Category {
    pub id: i64,
    pub name: String,
    pub slug: String,
    pub description: String,
    pub sort_order: i64,
}

/// tags 表行。
#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Tag {
    pub id: i64,
    pub name: String,
    pub slug: String,
}

/// 新建文章的输入。
#[derive(Debug, Clone, Deserialize)]
pub struct NewPost {
    pub title: String,
    pub slug: Option<String>,
    pub content_md: Option<String>,
    pub summary: Option<String>,
    pub category_id: Option<i64>,
    /// "draft" | "published"，缺省为 draft。
    pub status: Option<String>,
}

/// 更新文章的输入：None 表示不改动该字段（第 1 步简化约定）。
#[derive(Debug, Clone, Default, Deserialize)]
pub struct PostPatch {
    pub title: Option<String>,
    pub slug: Option<String>,
    pub content_md: Option<String>,
    pub summary: Option<String>,
    pub category_id: Option<i64>,
}
