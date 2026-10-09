//! 封面地址的创建、部分更新、兼容性与失败原子性。

use super::*;
use crate::models::{NewTag, PostPatch};
use serde_json::json;

async fn test_pool() -> (SqlitePool, tempfile::TempDir) {
    let directory = tempfile::tempdir().unwrap();
    let pool = crate::db::connect(&format!("sqlite:{}/test.db", directory.path().display()))
        .await
        .unwrap();
    (pool, directory)
}

fn new_post(title: &str, cover_url: Option<&str>) -> NewPost {
    serde_json::from_value(json!({ "title": title, "cover_url": cover_url })).unwrap()
}

#[test]
fn post_cover_patch_distinguishes_omitted_null_and_a_value() {
    let omitted: PostPatch = serde_json::from_value(json!({})).unwrap();
    let clear: PostPatch = serde_json::from_value(json!({ "cover_url": null })).unwrap();
    let set: PostPatch =
        serde_json::from_value(json!({ "cover_url": "/uploads/media/cover.png" })).unwrap();
    assert_eq!(omitted.cover_url, None);
    assert_eq!(clear.cover_url, Some(None));
    assert_eq!(set.cover_url, Some(Some("/uploads/media/cover.png".into())));

    let legacy: NewPost = serde_json::from_value(json!({ "title": "legacy input" })).unwrap();
    assert_eq!(legacy.cover_url, None);
}

#[tokio::test]
async fn post_cover_create_accepts_safe_urls_and_empty_values_for_articles_and_pages() {
    let (pool, _directory) = test_pool().await;
    for is_page in [false, true] {
        for url in [
            Some("  https://cdn.example/cover.png  "),
            Some("http://cdn.example/cover.png"),
            Some(" /uploads/media/cover.png "),
            Some("images/cover.png"),
            Some(" \t\n "),
            None,
        ] {
            let mut input = new_post("covered", url);
            input.is_page = Some(is_page);
            let post = create_post(&pool, &input).await.unwrap();
            let expected = url.map(str::trim).filter(|value| !value.is_empty());
            assert_eq!(post.cover_url.as_deref(), expected);
            assert_eq!(post.is_page, is_page);
            let detail = get_post_detail(&pool, post.id).await.unwrap().unwrap();
            assert_eq!(detail.post.cover_url.as_deref(), expected);
            assert_eq!(
                get_post_by_slug(&pool, &post.slug)
                    .await
                    .unwrap()
                    .unwrap()
                    .cover_url
                    .as_deref(),
                expected
            );
            let mut legacy_json = serde_json::to_value(&post).unwrap();
            legacy_json.as_object_mut().unwrap().remove("cover_url");
            assert_eq!(
                serde_json::from_value::<Post>(legacy_json)
                    .unwrap()
                    .cover_url,
                None
            );
        }
    }
}

#[tokio::test]
async fn post_cover_update_omits_preserve_and_null_or_blank_clear() {
    let (pool, _directory) = test_pool().await;
    for is_page in [false, true] {
        let mut input = new_post("initial", Some("https://cdn.example/original.png"));
        input.is_page = Some(is_page);
        let post = create_post(&pool, &input).await.unwrap();
        for (patch, expected) in [
            (
                json!({ "title": "renamed" }),
                Some("https://cdn.example/original.png"),
            ),
            (json!({ "cover_url": null }), None),
            (
                json!({ "cover_url": " /uploads/media/replacement.png " }),
                Some("/uploads/media/replacement.png"),
            ),
            (json!({ "cover_url": " \t\n " }), None),
        ] {
            let updated = update_post(&pool, post.id, &serde_json::from_value(patch).unwrap())
                .await
                .unwrap()
                .unwrap();
            assert_eq!(updated.cover_url.as_deref(), expected);
        }
    }
}

#[tokio::test]
async fn post_cover_invalid_create_and_patch_cannot_partially_change_rows_or_tags() {
    let (pool, _directory) = test_pool().await;
    let tag = crate::tags::create_tag(
        &pool,
        &NewTag {
            name: "preserved".into(),
            slug: None,
        },
    )
    .await
    .unwrap();
    let mut input = new_post("preserved title", Some("/uploads/media/safe.png"));
    input.tags = Some(vec![tag.id]);
    let post = create_post(&pool, &input).await.unwrap();
    let before = serde_json::to_value(&post).unwrap();
    for url in [
        "javascript:alert(1)",
        "data:image/svg+xml,<svg/>",
        "ftp://cdn.example/cover.png",
        "//evil.example/cover.png",
        "https://user:secret@cdn.example/cover.png",
        "https://cdn.example/a b.png",
        "/\\evil.example/cover.png",
        "java\nscript:alert(1)",
    ] {
        let mut invalid_input = new_post("must not be created", Some(url));
        invalid_input.tags = Some(vec![tag.id]);
        assert!(matches!(
            create_post(&pool, &invalid_input).await,
            Err(Error::InvalidInput(_))
        ));
        let invalid_patch: PostPatch = serde_json::from_value(json!({
            "title": "must not be saved", "content_md": "changed", "summary": "changed",
            "cover_url": url, "tags": []
        }))
        .unwrap();
        assert!(matches!(
            update_post(&pool, post.id, &invalid_patch).await,
            Err(Error::InvalidInput(_))
        ));
        let unchanged = get_post(&pool, post.id).await.unwrap().unwrap();
        assert_eq!(serde_json::to_value(unchanged).unwrap(), before, "{url}");
        assert_eq!(tags_for_post(&pool, post.id).await.unwrap()[0].id, tag.id);
        assert_eq!(list_posts(&pool, None, None, 100, 0).await.unwrap().1, 1);
    }
}
