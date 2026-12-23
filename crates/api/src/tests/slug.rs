//! slug 预览的认证、请求限制和与保存操作的一致性。

use super::{authed_cookie, call, json_req, test_state};
use crate::router::api_router;
use axum::http::{header, StatusCode};
use monoblog_core::slug::valid_slug;
use serde_json::json;

#[tokio::test]
async fn slug_preview_requires_session_and_same_origin() {
    let (state, _directory) = test_state().await;
    let app = api_router(state);
    let input = json!({ "text": "中文标题" });
    let (status, _) = call(
        &app,
        json_req("POST", "/api/admin/slug", None, Some(input.clone())),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let cookie = authed_cookie(&app).await;
    let mut cross_origin = json_req(
        "POST",
        "/api/admin/slug",
        Some(&cookie),
        Some(input.clone()),
    );
    cross_origin
        .headers_mut()
        .insert(header::HOST, "localhost:3000".parse().unwrap());
    cross_origin
        .headers_mut()
        .insert(header::ORIGIN, "https://evil.example".parse().unwrap());
    assert_eq!(call(&app, cross_origin).await.0, StatusCode::FORBIDDEN);
    let (status, value) = call(
        &app,
        json_req("POST", "/api/admin/slug", Some(&cookie), Some(input)),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(value, json!({ "slug": "zhong-wen-biao-ti" }));
}

#[tokio::test]
async fn slug_preview_matches_created_articles_and_draft_explicit_chinese_paths() {
    let (state, _directory) = test_state().await;
    let app = api_router(state);
    let cookie = authed_cookie(&app).await;
    let text = "Rust笔记2026";
    let (status, preview) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/slug",
            Some(&cookie),
            Some(json!({ "text": text })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(preview["slug"], "rust-bi-ji-2026");
    let (status, created) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/posts",
            Some(&cookie),
            Some(json!({ "title": text })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(created["slug"], preview["slug"]);
    let (status, duplicate) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/posts",
            Some(&cookie),
            Some(json!({ "title": "explicit", "slug": text })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(duplicate["slug"], "rust-bi-ji-2026-2");
    let url = format!("/api/admin/posts/{}", duplicate["id"]);
    let (status, updated) = call(
        &app,
        super::articles::versioned(
            json_req(
                "PUT",
                &url,
                Some(&cookie),
                Some(json!({ "slug": "中文路径" })),
            ),
            &duplicate,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(updated["slug"], "zhong-wen-lu-jing");
    let (status, _) = call(
        &app,
        super::articles::versioned(
            json_req(
                "PUT",
                &url,
                Some(&cookie),
                Some(json!({ "slug": "ascii_invalid" })),
            ),
            &updated,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn slug_preview_bounds_text_and_body_without_leaking_unvalidated_paths() {
    let (state, _directory) = test_state().await;
    let app = api_router(state);
    let cookie = authed_cookie(&app).await;
    for (text, expected) in [
        ("".to_string(), StatusCode::BAD_REQUEST),
        (" \t ".to_string(), StatusCode::BAD_REQUEST),
        ("中".repeat(1001), StatusCode::BAD_REQUEST),
        ("x".repeat(8192), StatusCode::PAYLOAD_TOO_LARGE),
        ("中".repeat(1000), StatusCode::OK),
        ("😀！".to_string(), StatusCode::OK),
    ] {
        let (status, value) = call(
            &app,
            json_req(
                "POST",
                "/api/admin/slug",
                Some(&cookie),
                Some(json!({ "text": text })),
            ),
        )
        .await;
        assert_eq!(status, expected);
        if expected == StatusCode::OK {
            assert!(valid_slug(value["slug"].as_str().unwrap()));
        }
    }
}
