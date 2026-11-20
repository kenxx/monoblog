use super::*;
use monoblog_core::{albums, categories, comments, db, posts, settings, tags};

async fn test_pool() -> (SqlitePool, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let url = format!("sqlite:{}/test.db", dir.path().display());
    let pool = db::connect(&url).await.unwrap();
    (pool, dir)
}

#[tokio::test]
async fn content_version_ignores_export_timestamp_and_private_state() {
    let (pool, _dir) = test_pool().await;
    let mut doc = build_export_doc(&pool).await.unwrap();
    let original = version_of(&mut doc).unwrap();
    doc.generated_at = "different timestamp".into();
    assert_eq!(version_of(&mut doc).unwrap(), original);
    assert_eq!(doc.generated_at, "different timestamp");

    settings::set_setting(&pool, "build:last", "private history")
        .await
        .unwrap();
    assert_eq!(content_version(&pool).await.unwrap(), original);
    settings::set_setting(&pool, "site_title", "new title")
        .await
        .unwrap();
    let (_, published_version) = versioned_snapshot_json(&pool).await.unwrap();
    assert_ne!(published_version, original);
    assert_eq!(content_version(&pool).await.unwrap(), published_version);
}

#[tokio::test]
async fn private_storage_and_ai_settings_are_excluded_from_content_snapshot() {
    let (pool, _dir) = test_pool().await;
    settings::set_setting(&pool, "storage:s3", "private-access-and-secret-values")
        .await
        .unwrap();
    settings::set_setting(&pool, "ai:model", "private-ai-key-and-model-settings")
        .await
        .unwrap();
    let snapshot = String::from_utf8(snapshot_json(&pool).await.unwrap()).unwrap();
    assert!(!snapshot.contains("private-access-and-secret-values"));
    assert!(!snapshot.contains("storage:s3"));
    assert!(!snapshot.contains("private-ai-key-and-model-settings"));
    assert!(!snapshot.contains("ai:model"));
    let doc: serde_json::Value = serde_json::from_str(&snapshot).unwrap();
    assert_eq!(doc["site"]["title"], "monoblog");
}

#[tokio::test]
async fn article_gallery_export_defaults_off_and_follows_explicit_boolean_settings() {
    let (pool, _directory) = test_pool().await;
    let default = build_export_doc(&pool).await.unwrap();
    assert!(!default.site.article_gallery_enabled);
    sqlx::query("DELETE FROM settings WHERE key = 'article_gallery_enabled'")
        .execute(&pool)
        .await
        .unwrap();
    let missing = build_export_doc(&pool).await.unwrap();
    assert!(!missing.site.article_gallery_enabled);
    for (value, enabled) in [("1", true), ("0", false), ("legacy-invalid", false)] {
        settings::set_setting(&pool, "article_gallery_enabled", value)
            .await
            .unwrap();
        let snapshot: serde_json::Value =
            serde_json::from_slice(&snapshot_json(&pool).await.unwrap()).unwrap();
        assert_eq!(snapshot["version"], 2);
        assert_eq!(snapshot["site"]["articleGalleryEnabled"], enabled);
        assert!(snapshot["site"].get("article_gallery_enabled").is_none());
    }
}

#[tokio::test]
async fn article_gallery_metadata_export_is_present_even_when_disabled_and_missing_settings_default(
) {
    let (pool, _directory) = test_pool().await;
    for missing in [false, true] {
        if missing {
            sqlx::query("DELETE FROM settings WHERE key IN ('article_gallery_name', 'article_gallery_description')")
                .execute(&pool).await.unwrap();
        }
        let snapshot: serde_json::Value =
            serde_json::from_slice(&snapshot_json(&pool).await.unwrap()).unwrap();
        assert_eq!(snapshot["version"], 2);
        assert_eq!(snapshot["site"]["articleGalleryEnabled"], false);
        assert_eq!(
            snapshot["site"]["articleGalleryName"],
            article_gallery::DEFAULT_NAME
        );
        assert_eq!(
            snapshot["site"]["articleGalleryDescription"],
            article_gallery::DEFAULT_DESCRIPTION
        );
        assert!(snapshot["site"].get("article_gallery_name").is_none());
        assert!(snapshot["site"]
            .get("article_gallery_description")
            .is_none());
    }
    settings::set_setting(&pool, "article_gallery_name", "文章里的照片")
        .await
        .unwrap();
    settings::set_setting(&pool, "article_gallery_description", "自定义说明\n第二行")
        .await
        .unwrap();
    for value in ["0", "1"] {
        settings::set_setting(&pool, "article_gallery_enabled", value)
            .await
            .unwrap();
        let snapshot: serde_json::Value =
            serde_json::from_slice(&snapshot_json(&pool).await.unwrap()).unwrap();
        assert_eq!(snapshot["site"]["articleGalleryName"], "文章里的照片");
        assert_eq!(
            snapshot["site"]["articleGalleryDescription"],
            "自定义说明\n第二行"
        );
        assert_eq!(snapshot["site"]["articleGalleryEnabled"], value == "1");
    }
    settings::set_setting(&pool, "article_gallery_description", "")
        .await
        .unwrap();
    let snapshot: serde_json::Value =
        serde_json::from_slice(&snapshot_json(&pool).await.unwrap()).unwrap();
    assert_eq!(snapshot["site"]["articleGalleryDescription"], "");
}

fn new_post(title: &str) -> NewPost {
    NewPost {
        title: title.into(),
        slug: None,
        content_md: Some("md".into()),
        summary: Some("sum".into()),
        cover_url: None,
        category_id: None,
        status: None,
        tags: None,
        comments_enabled: None,
        is_page: None,
        nav_order: None,
    }
}

#[tokio::test]
async fn post_cover_export_remains_v2_and_excludes_drafts_withdrawn_posts_and_page_covers() {
    let (pool, _directory) = test_pool().await;
    let mut published = new_post("covered published article");
    published.status = Some("published".into());
    published.cover_url = Some(" /uploads/media/published-cover.png ".into());
    let covered = posts::create_post(&pool, &published).await.unwrap();
    published.title = "published without cover".into();
    published.cover_url = None;
    let no_cover = posts::create_post(&pool, &published).await.unwrap();

    let mut draft = new_post("private draft");
    draft.cover_url = Some("https://cdn.example/draft-only-cover.png".into());
    posts::create_post(&pool, &draft).await.unwrap();
    let mut page = new_post("navigation page");
    page.is_page = Some(true);
    page.status = Some("published".into());
    page.cover_url = Some("https://cdn.example/page-only-cover.png".into());
    posts::create_post(&pool, &page).await.unwrap();
    let mut withdrawn = new_post("withdrawn article");
    withdrawn.status = Some("published".into());
    withdrawn.cover_url = Some("https://cdn.example/withdrawn-only-cover.png".into());
    let withdrawn = posts::create_post(&pool, &withdrawn).await.unwrap();
    posts::unpublish_post(&pool, withdrawn.id).await.unwrap();

    let snapshot = String::from_utf8(snapshot_json(&pool).await.unwrap()).unwrap();
    let doc: serde_json::Value = serde_json::from_str(&snapshot).unwrap();
    assert_eq!(doc["version"], 2);
    let exported = doc["posts"].as_array().unwrap();
    assert_eq!(exported.len(), 2);
    let covered = exported
        .iter()
        .find(|post| post["id"] == covered.id)
        .unwrap();
    assert_eq!(covered["coverUrl"], "/uploads/media/published-cover.png");
    assert!(covered.get("cover_url").is_none());
    let no_cover = exported
        .iter()
        .find(|post| post["id"] == no_cover.id)
        .unwrap();
    assert!(no_cover.get("coverUrl").unwrap().is_null());
    assert_eq!(doc["pages"].as_array().unwrap().len(), 1);
    assert!(doc["pages"][0].get("coverUrl").is_none());
    for private in [
        "draft-only-cover",
        "withdrawn-only-cover",
        "page-only-cover",
    ] {
        assert!(!snapshot.contains(private), "{private}");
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
    let tag = tags::create_tag(
        pool,
        &NewTag {
            name: "rust".into(),
            slug: None,
        },
    )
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
            media_type: None,
            original_url: None,
            video_url: None,
            motion_original_url: None,
            duration_ms: None,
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
            media_type: None,
            original_url: None,
            video_url: None,
            motion_original_url: None,
            duration_ms: None,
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

#[test]
fn explicit_null_is_distinct_from_an_omitted_patch_field() {
    let unchanged: PostPatch = serde_json::from_str("{}").unwrap();
    let clear: PostPatch = serde_json::from_str(r#"{"category_id":null}"#).unwrap();
    let set: PostPatch = serde_json::from_str(r#"{"category_id":42}"#).unwrap();
    assert_eq!(unchanged.category_id, None);
    assert_eq!(clear.category_id, Some(None));
    assert_eq!(set.category_id, Some(Some(42)));

    let unchanged: PhotoPatch = serde_json::from_str("{}").unwrap();
    let clear: PhotoPatch = serde_json::from_str(r#"{"taken_at":null}"#).unwrap();
    let set: PhotoPatch = serde_json::from_str(r#"{"taken_at":"2026-01-01T00:00:00Z"}"#).unwrap();
    assert_eq!(unchanged.taken_at, None);
    assert_eq!(clear.taken_at, Some(None));
    assert_eq!(set.taken_at, Some(Some("2026-01-01T00:00:00Z".into())));
}

#[tokio::test]
async fn export_replaces_invalid_legacy_page_sizes_with_the_default() {
    let (pool, _dir) = test_pool().await;
    for value in ["0", "-1", "101", "invalid"] {
        settings::set_setting(&pool, "posts_per_page", value)
            .await
            .unwrap();
        assert_eq!(
            build_export_doc(&pool).await.unwrap().site.posts_per_page,
            10
        );
    }
}

#[tokio::test]
async fn v2_schema_comments_default_off() {
    let (pool, _dir) = test_pool().await;
    let (published_id, _) = seed(&pool).await;

    let bytes = snapshot_json(&pool).await.unwrap();
    let v: serde_json::Value = serde_json::from_slice(&bytes).unwrap();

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
    assert!(
        pages[0].get("publishedAt").is_none(),
        "pages 不带 publishedAt"
    );

    // categories / tags
    assert_eq!(v["categories"].as_array().unwrap().len(), 1);
    assert_eq!(v["tags"].as_array().unwrap().len(), 1);

    // albums
    let album_list = v["albums"].as_array().unwrap();
    assert_eq!(album_list.len(), 1);
    let a = &album_list[0];
    assert_eq!(a["slug"], "trip");
    assert_eq!(a["photoCount"], 2);
    assert_eq!(a["coverUrl"], "https://cdn.example/1t.jpg");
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
    settings::set_setting(&pool, "comments_default", "1")
        .await
        .unwrap();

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
        &PostPatch {
            comments_enabled: Some(false),
            ..Default::default()
        },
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
