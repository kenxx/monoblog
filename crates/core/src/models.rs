//! 数据模型（字段按计划书第 5 章；时间一律为 UTC ISO8601 文本）。

use serde::{Deserialize, Deserializer, Serialize};

/// 保留 PATCH 中省略字段与显式 null 的区别。
fn deserialize_nullable_patch<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

// ================= 文章 =================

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
    pub revision: i64,
    pub slug: String,
    pub title: String,
    pub content_md: String,
    pub summary: String,
    #[serde(default)]
    pub cover_url: Option<String>,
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

/// 文章详情：文章行 + 标签列表（GET 文章详情返回它）。
#[derive(Debug, Clone, Serialize)]
pub struct PostDetail {
    #[serde(flatten)]
    pub post: Post,
    pub tags: Vec<Tag>,
}

/// 新建文章的输入。
#[derive(Debug, Clone, Deserialize)]
pub struct NewPost {
    pub title: String,
    pub slug: Option<String>,
    pub content_md: Option<String>,
    pub summary: Option<String>,
    pub cover_url: Option<String>,
    pub category_id: Option<i64>,
    /// "draft" | "published"，缺省为 draft。
    pub status: Option<String>,
    /// 标签 id 列表（新建时直接关联）。
    pub tags: Option<Vec<i64>>,
    pub comments_enabled: Option<bool>,
    pub is_page: Option<bool>,
    pub nav_order: Option<i64>,
}

/// 更新文章的输入：None 表示不改动该字段（第 1 步简化约定）。
/// tags 为替换式：Some(列表) 则把文章的标签整体替换为该列表。
/// category_id / cover_url 可用显式 null 清空，省略时不改动。
#[derive(Debug, Clone, Default, Deserialize)]
pub struct PostPatch {
    pub title: Option<String>,
    pub slug: Option<String>,
    pub content_md: Option<String>,
    pub summary: Option<String>,
    #[serde(default, deserialize_with = "deserialize_nullable_patch")]
    pub cover_url: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_nullable_patch")]
    pub category_id: Option<Option<i64>>,
    pub tags: Option<Vec<i64>>,
    pub comments_enabled: Option<bool>,
    pub is_page: Option<bool>,
    pub nav_order: Option<i64>,
}

// ================= 分类 / 标签 =================

/// categories 表行。
#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Category {
    pub id: i64,
    pub name: String,
    pub slug: String,
    pub description: String,
    pub sort_order: i64,
}

/// 新建分类的输入。
#[derive(Debug, Clone, Deserialize)]
pub struct NewCategory {
    pub name: String,
    pub slug: Option<String>,
    pub description: Option<String>,
    pub sort_order: Option<i64>,
}

/// 更新分类的输入：None 表示不改动。
#[derive(Debug, Clone, Default, Deserialize)]
pub struct CategoryPatch {
    pub name: Option<String>,
    pub slug: Option<String>,
    pub description: Option<String>,
    pub sort_order: Option<i64>,
}

/// tags 表行。
#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Tag {
    pub id: i64,
    pub name: String,
    pub slug: String,
}

/// 新建标签的输入。
#[derive(Debug, Clone, Deserialize)]
pub struct NewTag {
    pub name: String,
    pub slug: Option<String>,
}

/// 更新标签的输入：None 表示不改动。
#[derive(Debug, Clone, Default, Deserialize)]
pub struct TagPatch {
    pub name: Option<String>,
    pub slug: Option<String>,
}

// ================= 相册 / 照片 =================

/// albums 表行。
#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Album {
    pub id: i64,
    pub name: String,
    pub slug: String,
    pub description: String,
    pub cover_photo_id: Option<i64>,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
}

/// 相册列表项：相册行 + 照片数与封面图片地址。
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct AlbumWithCount {
    pub id: i64,
    pub name: String,
    pub slug: String,
    pub description: String,
    pub cover_photo_id: Option<i64>,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
    pub photo_count: i64,
    pub cover_url: Option<String>,
}

/// 新建相册的输入。
#[derive(Debug, Clone, Deserialize)]
pub struct NewAlbum {
    pub name: String,
    pub slug: Option<String>,
    pub description: Option<String>,
    pub sort_order: Option<i64>,
}

/// 更新相册的输入：None 表示不改动。
#[derive(Debug, Clone, Default, Deserialize)]
pub struct AlbumPatch {
    pub name: Option<String>,
    pub slug: Option<String>,
    pub description: Option<String>,
    pub sort_order: Option<i64>,
}

/// photos 表行。
#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Photo {
    pub id: i64,
    pub album_id: i64,
    pub s3_key: String,
    pub url: String,
    pub thumb_url: String,
    #[serde(default = "default_photo_media_type")]
    pub media_type: String,
    #[serde(default)]
    pub original_url: String,
    #[serde(default)]
    pub video_url: String,
    #[serde(default)]
    pub motion_original_url: String,
    #[serde(default)]
    pub duration_ms: Option<i64>,
    pub caption: String,
    pub taken_at: Option<String>,
    pub sort_order: i64,
    pub created_at: String,
}

fn default_photo_media_type() -> String {
    "image".into()
}

/// 新建照片的输入（照片已上传到本地或 S3，这里只登记元数据）。
#[derive(Debug, Clone, Deserialize)]
pub struct NewPhoto {
    pub s3_key: String,
    pub url: String,
    pub thumb_url: Option<String>,
    pub media_type: Option<String>,
    pub original_url: Option<String>,
    pub video_url: Option<String>,
    pub motion_original_url: Option<String>,
    pub duration_ms: Option<i64>,
    pub caption: Option<String>,
    pub taken_at: Option<String>,
    pub sort_order: Option<i64>,
}

/// 更新照片的输入：None 表示不改动；taken_at 用 Some(None) 清空。
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PhotoPatch {
    pub caption: Option<String>,
    #[serde(default, deserialize_with = "deserialize_nullable_patch")]
    pub taken_at: Option<Option<String>>,
    pub sort_order: Option<i64>,
    pub album_id: Option<i64>,
}

// ================= 评论 =================

/// 评论状态。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CommentStatus {
    Pending,
    Approved,
    Rejected,
    Spam,
}

impl CommentStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            CommentStatus::Pending => "pending",
            CommentStatus::Approved => "approved",
            CommentStatus::Rejected => "rejected",
            CommentStatus::Spam => "spam",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "pending" => Some(CommentStatus::Pending),
            "approved" => Some(CommentStatus::Approved),
            "rejected" => Some(CommentStatus::Rejected),
            "spam" => Some(CommentStatus::Spam),
            _ => None,
        }
    }
}

/// comments 表行。
#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Comment {
    pub id: i64,
    pub post_id: i64,
    pub author_name: String,
    pub author_email: String,
    pub content: String,
    pub status: String,
    pub ip_hash: String,
    pub created_at: String,
}

impl Comment {
    pub fn status_enum(&self) -> Option<CommentStatus> {
        CommentStatus::parse(&self.status)
    }
}

/// 访客提交评论的输入（邮箱只存不公开）。
#[derive(Debug, Clone, Deserialize)]
pub struct NewComment {
    pub author_name: String,
    pub author_email: Option<String>,
    pub content: String,
}

/// 后台审核队列行：评论 + 所属文章标题。
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct AdminComment {
    pub id: i64,
    pub post_id: i64,
    pub post_title: String,
    pub author_name: String,
    pub author_email: String,
    pub content: String,
    pub status: String,
    pub created_at: String,
}

/// 公开评论：只含可公开字段。
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct PublicComment {
    pub id: i64,
    pub author_name: String,
    pub content: String,
    pub created_at: String,
}

// ================= 图床登记 / 设置 =================

/// media 表行：文章写作素材（图片/附件）登记。
#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Media {
    pub id: i64,
    pub s3_key: String,
    pub url: String,
    pub kind: String,
    pub size: i64,
    pub created_at: String,
}

/// 登记一条媒体记录的输入（文件已上传到本地或 S3）。
#[derive(Debug, Clone, Deserialize)]
pub struct NewMedia {
    pub key: String,
    pub url: String,
    pub kind: Option<String>,
    pub size: Option<i64>,
}

/// settings 表行。
#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Setting {
    pub key: String,
    pub value: String,
}
