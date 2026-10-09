use super::*;
use crate::{albums, categories, db, models::*, posts, tags, Error};
use serde_json::json;
use sqlx::SqlitePool;

async fn test_pool() -> (SqlitePool, tempfile::TempDir) {
    let directory = tempfile::tempdir().unwrap();
    let pool = db::connect(&format!("sqlite:{}/test.db", directory.path().display()))
        .await
        .unwrap();
    (pool, directory)
}

#[test]
fn pinyin_slug_preserves_ascii_words_digits_and_bounds() {
    for (text, expected) in [
        ("中文标题", "zhong-wen-biao-ti"),
        ("Rust笔记2026", "rust-bi-ji-2026"),
        ("React Hooks 与 API 2", "react-hooks-yu-api-2"),
        ("你好，世界！", "ni-hao-shi-jie"),
        ("女吕", "nv-lv"),
        ("A😀中文--B", "a-zhong-wen-b"),
    ] {
        assert_eq!(slugify(text, "post"), expected, "{text}");
        assert_eq!(normalize_explicit_slug(text, "post").unwrap(), expected);
    }
    for text in ["中文".repeat(200), "a".repeat(250), "😀！".into()] {
        assert!(valid_slug(&slugify(&text, "post")), "{text}");
    }
    assert!(valid_slug(&slugify("😀！", "invalid prefix")));
    assert_eq!(
        normalize_explicit_slug(" ABC-123 ", "post").unwrap(),
        "abc-123"
    );
    for invalid in ["", "a b", "a_b", "a--b", "-abc", "abc-", "😀", "ábc"] {
        assert!(
            normalize_explicit_slug(invalid, "post").is_err(),
            "{invalid}"
        );
    }
}

#[tokio::test]
async fn pinyin_post_create_patch_collision_and_published_permalink_rules() {
    let (pool, _directory) = test_pool().await;
    let automatic: NewPost = serde_json::from_value(json!({ "title": "中文标题" })).unwrap();
    let first = posts::create_post(&pool, &automatic).await.unwrap();
    assert_eq!(first.slug, "zhong-wen-biao-ti");
    let explicit: NewPost =
        serde_json::from_value(json!({ "title": "another", "slug": " 中文标题 " })).unwrap();
    let second = posts::create_post(&pool, &explicit).await.unwrap();
    assert_eq!(second.slug, "zhong-wen-biao-ti-2");
    let duplicate: PostPatch =
        serde_json::from_value(json!({ "title": "must not save", "slug": "中文标题" })).unwrap();
    assert!(matches!(
        posts::update_post(&pool, second.id, &duplicate).await,
        Err(Error::InvalidInput(_))
    ));
    let renamed: PostPatch = serde_json::from_value(json!({ "slug": " 新的路径 " })).unwrap();
    let changed = posts::update_post(&pool, second.id, &renamed)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(changed.slug, "xin-de-lu-jing");
    assert_eq!(changed.title, "another");
    let invalid: PostPatch = serde_json::from_value(json!({ "slug": "ascii invalid" })).unwrap();
    assert!(matches!(
        posts::update_post(&pool, second.id, &invalid).await,
        Err(Error::InvalidInput(_))
    ));
    let invalid: NewPost =
        serde_json::from_value(json!({ "title": "invalid", "slug": "ascii_invalid" })).unwrap();
    assert!(matches!(
        posts::create_post(&pool, &invalid).await,
        Err(Error::InvalidInput(_))
    ));
    posts::publish_post(&pool, first.id).await.unwrap();
    assert!(matches!(
        posts::update_post(&pool, first.id, &renamed).await,
        Err(Error::InvalidInput(_))
    ));
    let same: PostPatch = serde_json::from_value(json!({ "slug": "中文标题" })).unwrap();
    assert_eq!(
        posts::update_post(&pool, first.id, &same)
            .await
            .unwrap()
            .unwrap()
            .slug,
        first.slug
    );
    posts::unpublish_post(&pool, first.id).await.unwrap();
    assert!(matches!(
        posts::update_post(&pool, first.id, &renamed).await,
        Err(Error::InvalidInput(_))
    ));
}

#[tokio::test]
async fn pinyin_categories_tags_and_albums_share_automatic_and_explicit_slug_rules() {
    let (pool, _directory) = test_pool().await;
    let category: NewCategory = serde_json::from_value(json!({ "name": "技术" })).unwrap();
    let first = categories::create_category(&pool, &category).await.unwrap();
    let second = categories::create_category(&pool, &category).await.unwrap();
    assert_eq!(first.slug, "ji-shu");
    assert_eq!(second.slug, "ji-shu-2");
    let patch = serde_json::from_value(json!({ "slug": "新分类" })).unwrap();
    assert_eq!(
        categories::update_category(&pool, first.id, &patch)
            .await
            .unwrap()
            .unwrap()
            .slug,
        "xin-fen-lei"
    );
    let category = serde_json::from_value(json!({ "name": "other", "slug": "中文路径" })).unwrap();
    assert_eq!(
        categories::create_category(&pool, &category)
            .await
            .unwrap()
            .slug,
        "zhong-wen-lu-jing"
    );
    let tag: NewTag = serde_json::from_value(json!({ "name": "技术" })).unwrap();
    let first = tags::create_tag(&pool, &tag).await.unwrap();
    assert_eq!(first.slug, "ji-shu");
    assert_eq!(
        tags::create_tag(&pool, &tag).await.unwrap().slug,
        "ji-shu-2"
    );
    let patch = serde_json::from_value(json!({ "slug": "新标签" })).unwrap();
    assert_eq!(
        tags::update_tag(&pool, first.id, &patch)
            .await
            .unwrap()
            .unwrap()
            .slug,
        "xin-biao-qian"
    );
    let tag = serde_json::from_value(json!({ "name": "other", "slug": "中文路径" })).unwrap();
    assert_eq!(
        tags::create_tag(&pool, &tag).await.unwrap().slug,
        "zhong-wen-lu-jing"
    );
    let album: NewAlbum = serde_json::from_value(json!({ "name": "旅行" })).unwrap();
    let first = albums::create_album(&pool, &album).await.unwrap();
    assert_eq!(first.slug, "lv-xing");
    let patch = serde_json::from_value(json!({ "slug": "中文相册" })).unwrap();
    assert_eq!(
        albums::update_album(&pool, first.id, &patch)
            .await
            .unwrap()
            .unwrap()
            .slug,
        "zhong-wen-xiang-ce"
    );
}
