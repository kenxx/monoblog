//! 自动文章相册的后台访问、默认配置与保存校验契约。

use super::{authed_cookie, call, json_req, test_state};
use crate::router::build_router;
use axum::http::{header, StatusCode};
use monoblog_core::article_gallery;
use serde_json::json;

#[tokio::test]
async fn article_gallery_requires_auth_and_returns_only_published_articles_without_public_enabling()
{
    let (state, _directory) = test_state().await;
    let app = build_router(state);
    let (status, _) = call(
        &app,
        json_req("GET", "/api/admin/article-gallery", None, None),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let cookie = authed_cookie(&app).await;
    for (title, status, is_page) in [
        ("article with image", "published", false),
        ("article without image", "published", false),
        ("private draft", "draft", false),
        ("navigation page", "published", true),
    ] {
        let (response, _) = call(
            &app,
            json_req("POST", "/api/admin/posts", Some(&cookie), Some(json!({
                "title": title, "status": status, "is_page": is_page,
                "content_md": if title.contains("with image") { "![图片](/uploads/image.png)" } else { "普通正文" },
                "cover_url": if title.contains("with image") { Some("/uploads/cover.png") } else { None },
            }))),
        ).await;
        assert_eq!(response, StatusCode::CREATED);
    }
    let (status, gallery) = call(
        &app,
        json_req("GET", "/api/admin/article-gallery", Some(&cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(gallery["name"], article_gallery::DEFAULT_NAME);
    assert_eq!(gallery["description"], article_gallery::DEFAULT_DESCRIPTION);
    assert_eq!(gallery["enabled"], false);
    let posts = gallery["posts"].as_array().unwrap();
    assert_eq!(posts.len(), 2);
    assert!(posts
        .iter()
        .all(|post| !post["title"].as_str().unwrap().contains("private")
            && post["title"] != "navigation page"));
    let mut fields: Vec<_> = posts[0]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    fields.sort_unstable();
    assert_eq!(
        fields,
        [
            "content_md",
            "cover_url",
            "id",
            "published_at",
            "slug",
            "title"
        ]
    );
    assert_eq!(
        call(
            &app,
            json_req("GET", "/api/public/article-gallery", None, None)
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    // 数字相册接口继续返回独立数组，不混入自动文章相册。
    let (status, albums) = call(
        &app,
        json_req("GET", "/api/admin/albums", Some(&cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(albums, json!({ "albums": [] }));
}

#[tokio::test]
async fn article_gallery_metadata_settings_default_if_missing_and_are_saved_with_trimmed_name() {
    let (state, _directory) = test_state().await;
    let pool = state.db.clone();
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;
    for missing in [false, true] {
        if missing {
            sqlx::query("DELETE FROM settings WHERE key IN ('article_gallery_name', 'article_gallery_description')")
                .execute(&pool).await.unwrap();
        }
        let (status, settings) = call(
            &app,
            json_req("GET", "/api/admin/settings", Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            settings["settings"]["article_gallery_name"],
            article_gallery::DEFAULT_NAME
        );
        assert_eq!(
            settings["settings"]["article_gallery_description"],
            article_gallery::DEFAULT_DESCRIPTION
        );
    }
    let patch = json!({
        "article_gallery_name": "  我的文章图片\t", "article_gallery_description": "说明\n保留换行",
        "article_gallery_enabled": "1",
    });
    let (status, _) = call(
        &app,
        json_req("PUT", "/api/admin/settings", None, Some(patch.clone())),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let mut cross_origin = json_req(
        "PUT",
        "/api/admin/settings",
        Some(&cookie),
        Some(patch.clone()),
    );
    cross_origin
        .headers_mut()
        .insert(header::HOST, "admin.example.com".parse().unwrap());
    cross_origin
        .headers_mut()
        .insert(header::ORIGIN, "https://evil.example".parse().unwrap());
    assert_eq!(call(&app, cross_origin).await.0, StatusCode::FORBIDDEN);
    assert_eq!(
        call(
            &app,
            json_req("PUT", "/api/admin/settings", Some(&cookie), Some(patch))
        )
        .await
        .0,
        StatusCode::OK
    );
    let (status, gallery) = call(
        &app,
        json_req("GET", "/api/admin/article-gallery", Some(&cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(gallery["name"], "我的文章图片");
    assert_eq!(gallery["description"], "说明\n保留换行");
    assert_eq!(gallery["enabled"], true);
}

#[tokio::test]
async fn article_gallery_metadata_validation_rejects_whole_batches_and_counts_unicode_characters() {
    let (state, _directory) = test_state().await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;
    let accepted = json!({
        "article_gallery_name": "图".repeat(200),
        "article_gallery_description": "片".repeat(2000),
        "site_title": "preserved title",
    });
    assert_eq!(
        call(
            &app,
            json_req("PUT", "/api/admin/settings", Some(&cookie), Some(accepted))
        )
        .await
        .0,
        StatusCode::OK
    );
    for (key, invalid) in [
        ("article_gallery_name", "".into()),
        ("article_gallery_name", " \t\n ".into()),
        ("article_gallery_name", "图".repeat(201)),
        ("article_gallery_description", "片".repeat(2001)),
    ] {
        let patch = json!({ (key): invalid, "site_title": "must not save", "article_gallery_enabled": "1" });
        assert_eq!(
            call(
                &app,
                json_req("PUT", "/api/admin/settings", Some(&cookie), Some(patch))
            )
            .await
            .0,
            StatusCode::BAD_REQUEST
        );
        let (status, unchanged) = call(
            &app,
            json_req("GET", "/api/admin/settings", Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(unchanged["settings"]["site_title"], "preserved title");
        assert_eq!(
            unchanged["settings"]["article_gallery_name"],
            "图".repeat(200)
        );
        assert_eq!(
            unchanged["settings"]["article_gallery_description"],
            "片".repeat(2000)
        );
        assert_eq!(unchanged["settings"]["article_gallery_enabled"], "0");
    }
    assert_eq!(
        call(
            &app,
            json_req(
                "PUT",
                "/api/admin/settings",
                Some(&cookie),
                Some(json!({ "article_gallery_description": "" }))
            )
        )
        .await
        .0,
        StatusCode::OK
    );
    let (_, gallery) = call(
        &app,
        json_req("GET", "/api/admin/article-gallery", Some(&cookie), None),
    )
    .await;
    assert_eq!(gallery["description"], "");
}
