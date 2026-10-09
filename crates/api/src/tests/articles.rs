//! 文章生命周期与导航页接口契约。

use super::{authed_cookie, call, json_req, test_state};
use crate::router::build_router;
use axum::http::StatusCode;
use serde_json::json;

#[tokio::test]
async fn post_crud_publish_unpublish() {
    let (state, _dir) = test_state().await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;

    // 新建（含标签与开关）
    let (status, v) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/posts",
            Some(&cookie),
            Some(json!({
                "title": "第一篇",
                "content_md": "# hi",
                "tags": [],
                "comments_enabled": true,
                "is_page": false,
                "nav_order": 5
            })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let id = v["id"].as_i64().unwrap();
    assert_eq!(v["tags"], json!([]));
    assert_eq!(v["comments_enabled"], json!(true));
    assert_eq!(v["nav_order"], json!(5));

    // 详情含 tags
    let (status, v) = call(
        &app,
        json_req(
            "GET",
            &format!("/api/admin/posts/{id}"),
            Some(&cookie),
            None,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(v.get("tags").is_some());

    // 更新
    let (status, v) = call(
        &app,
        json_req(
            "PUT",
            &format!("/api/admin/posts/{id}"),
            Some(&cookie),
            Some(json!({ "title": "改名了" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["title"], json!("改名了"));

    // 发布 / 撤回
    let (status, v) = call(
        &app,
        json_req(
            "POST",
            &format!("/api/admin/posts/{id}/publish"),
            Some(&cookie),
            None,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["status"], json!("published"));
    let (status, v) = call(
        &app,
        json_req(
            "POST",
            &format!("/api/admin/posts/{id}/unpublish"),
            Some(&cookie),
            None,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["status"], json!("draft"));

    // 删除
    let (status, _) = call(
        &app,
        json_req(
            "DELETE",
            &format!("/api/admin/posts/{id}"),
            Some(&cookie),
            None,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = call(
        &app,
        json_req(
            "GET",
            &format!("/api/admin/posts/{id}"),
            Some(&cookie),
            None,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn pages_endpoint_lists_only_pages() {
    let (state, _dir) = test_state().await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;

    for (title, is_page) in [("关于", true), ("文章", false)] {
        let (status, _) = call(
            &app,
            json_req(
                "POST",
                "/api/admin/posts",
                Some(&cookie),
                Some(json!({ "title": title, "is_page": is_page })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
    }
    let (status, v) = call(
        &app,
        json_req("GET", "/api/admin/pages", Some(&cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let pages = v["pages"].as_array().unwrap();
    assert_eq!(pages.len(), 1);
    assert_eq!(pages[0]["title"], json!("关于"));
}

#[tokio::test]
async fn post_cover_api_create_update_clear_and_reject_invalid_urls() {
    let (state, _directory) = test_state().await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;
    let (status, post) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/posts",
            Some(&cookie),
            Some(json!({
                "title": "covered article", "cover_url": " /uploads/media/original.png "
            })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(post["cover_url"], "/uploads/media/original.png");
    let url = format!("/api/admin/posts/{}", post["id"]);
    let (status, listed) = call(
        &app,
        json_req("GET", "/api/admin/posts", Some(&cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(listed["posts"][0]["cover_url"], post["cover_url"]);

    for (patch, expected) in [
        (
            json!({ "title": "renamed article" }),
            json!("/uploads/media/original.png"),
        ),
        (
            json!({ "cover_url": " https://cdn.example/replacement.png " }),
            json!("https://cdn.example/replacement.png"),
        ),
        (json!({ "cover_url": null }), json!(null)),
        (
            json!({ "cover_url": "/uploads/media/another.png" }),
            json!("/uploads/media/another.png"),
        ),
        (json!({ "cover_url": " \t " }), json!(null)),
    ] {
        let (status, updated) = call(&app, json_req("PUT", &url, Some(&cookie), Some(patch))).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(updated["cover_url"], expected);
    }

    let (status, _) = call(
        &app,
        json_req(
            "PUT",
            &url,
            Some(&cookie),
            Some(json!({ "title": "must not save", "cover_url": "javascript:alert(1)" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, unchanged) = call(&app, json_req("GET", &url, Some(&cookie), None)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(unchanged["title"], "renamed article");
    assert!(unchanged["cover_url"].is_null());
}
