//! 公开评论、审核、限流与跨源访问契约。

use super::with_ip;
use super::{authed_cookie, call, json_req, test_state};
use crate::router::build_router;
use axum::http::StatusCode;
use axum::{body::Body, http::header, Router};
use serde_json::json;
use tower::ServiceExt;

async fn make_commentable_post(app: &Router, cookie: &str) -> (i64, String) {
    let (status, v) = call(
        app,
        json_req(
            "POST",
            "/api/admin/posts",
            Some(cookie),
            Some(json!({ "title": "评论测试", "status": "published", "comments_enabled": true })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let id = v["id"].as_i64().unwrap();
    let slug = v["slug"].as_str().unwrap().to_string();
    // 开站点总开关
    let (status, _) = call(
        app,
        json_req(
            "PUT",
            "/api/admin/settings",
            Some(cookie),
            Some(json!({ "comments_default": "1" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    (id, slug)
}

#[tokio::test]
async fn public_comment_submit_and_moderation() {
    let (state, _dir) = test_state().await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;
    let (_pid, slug) = make_commentable_post(&app, &cookie).await;
    let uri = format!("/api/public/posts/{slug}/comments");

    // 提交 → 201，待审时公开列表为空
    let (status, _) = call(
        &app,
        json_req(
            "POST",
            &uri,
            None,
            Some(json!({ "author_name": "访客", "content": "写得好" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, v) = call(&app, json_req("GET", &uri, None, None)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["comments"].as_array().unwrap().len(), 0);

    // 后台审核队列 → 通过
    let (status, v) = call(
        &app,
        json_req(
            "GET",
            "/api/admin/comments?status=pending",
            Some(&cookie),
            None,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let cid = v["comments"][0]["id"].as_i64().unwrap();
    assert_eq!(v["comments"][0]["post_title"], json!("评论测试"));
    // 邮箱不出现在审核列表 JSON
    assert!(v["comments"][0].get("author_email").is_none());

    let (status, _) = call(
        &app,
        json_req(
            "POST",
            &format!("/api/admin/comments/{cid}/approve"),
            Some(&cookie),
            None,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // 公开列表出现，且只有公开字段
    let (status, v) = call(&app, json_req("GET", &uri, None, None)).await;
    assert_eq!(status, StatusCode::OK);
    let list = v["comments"].as_array().unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["author_name"], json!("访客"));
    assert!(list[0].get("author_email").is_none());

    // 批量拒绝
    let (status, _) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/comments/batch",
            Some(&cookie),
            Some(json!({ "ids": [cid], "action": "reject" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, v) = call(&app, json_req("GET", &uri, None, None)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["comments"].as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn public_comment_validation_and_limits() {
    let (state, _dir) = test_state().await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;
    let (_pid, slug) = make_commentable_post(&app, &cookie).await;
    let uri = format!("/api/public/posts/{slug}/comments");
    let submit = |content: &str, ip: [u8; 4]| {
        let req = with_ip(
            axum::http::Request::builder()
                .uri(&uri)
                .method("POST")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({ "author_name": "n", "content": content }).to_string(),
                ))
                .unwrap(),
            ip,
        );
        let app = &app;
        async move {
            let resp = app.clone().oneshot(req).await.unwrap();
            resp.status()
        }
    };

    // 超长 → 400
    assert_eq!(
        submit(&"x".repeat(2001), [10, 0, 0, 1]).await,
        StatusCode::BAD_REQUEST
    );
    // 超链 → 400
    assert_eq!(
        submit(
            "a https://1 b https://2 c https://3 d https://4",
            [10, 0, 0, 2]
        )
        .await,
        StatusCode::BAD_REQUEST
    );
    // 同一 IP 10 次后 → 429
    for i in 0..10 {
        assert_eq!(
            submit(&format!("ok {i}"), [10, 0, 0, 3]).await,
            StatusCode::CREATED
        );
    }
    assert_eq!(
        submit("one more", [10, 0, 0, 3]).await,
        StatusCode::TOO_MANY_REQUESTS
    );
    // 不存在的 slug → 404
    let (status, _) = call(
        &app,
        json_req("GET", "/api/public/posts/nope/comments", None, None),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn public_comment_disabled_returns_404() {
    let (state, _dir) = test_state().await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;
    // comments_default 保持 0（默认）
    let (status, v) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/posts",
            Some(&cookie),
            Some(json!({ "title": "t", "status": "published", "comments_enabled": true })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let slug = v["slug"].as_str().unwrap().to_string();
    let uri = format!("/api/public/posts/{slug}/comments");
    let (status, _) = call(&app, json_req("GET", &uri, None, None)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = call(
        &app,
        json_req(
            "POST",
            &uri,
            None,
            Some(json!({ "author_name": "n", "content": "c" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn public_comment_cors_preflight_does_not_enable_admin_cors() {
    let (state, _dir) = test_state().await;
    let app = build_router(state);
    for uri in ["/api/public/posts/test/comments", "/api/admin/login"] {
        let req = axum::http::Request::builder()
            .method("OPTIONS")
            .uri(uri)
            .header(header::ORIGIN, "https://static.example")
            .header(header::ACCESS_CONTROL_REQUEST_METHOD, "POST")
            .header(header::ACCESS_CONTROL_REQUEST_HEADERS, "content-type")
            .body(Body::empty())
            .unwrap();
        let resp = app.clone().oneshot(req).await.unwrap();
        if uri.starts_with("/api/public/") {
            assert_eq!(resp.status(), StatusCode::OK);
            assert_eq!(resp.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN], "*");
            assert!(resp.headers()[header::ACCESS_CONTROL_ALLOW_METHODS]
                .to_str()
                .unwrap()
                .contains("POST"));
            assert_eq!(
                resp.headers()[header::ACCESS_CONTROL_ALLOW_HEADERS],
                "content-type"
            );
            assert!(!resp
                .headers()
                .contains_key(header::ACCESS_CONTROL_ALLOW_CREDENTIALS));
        } else {
            assert!(!resp
                .headers()
                .contains_key(header::ACCESS_CONTROL_ALLOW_ORIGIN));
        }
    }
    let req = axum::http::Request::builder()
        .uri("/api/public/posts/missing/comments")
        .header(header::ORIGIN, "https://static.example")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
    assert_eq!(resp.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN], "*");
}

#[tokio::test]
async fn comment_pages_return_stable_bounded_cursor_and_no_private_fields() {
    let (state, _dir) = test_state().await;
    let pool = state.db.clone();
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;
    sqlx::query("UPDATE settings SET value = '1' WHERE key = 'comments_default'")
        .execute(&pool)
        .await
        .unwrap();
    let post = sqlx::query_scalar::<_, i64>("INSERT INTO posts (slug, title, status, comments_enabled, created_at, updated_at) VALUES ('paged-comments','Page for comments','published',1,'now','now') RETURNING id")
        .fetch_one(&pool).await.unwrap();
    for author in ["One", "Two", "Three"] {
        sqlx::query("INSERT INTO comments (post_id, author_name, author_email, content, status, ip_hash, created_at) VALUES (?, ?, 'private@example.test', 'body', 'approved', 'hash', 'now')")
            .bind(post).bind(author).execute(&pool).await.unwrap();
    }
    let (status, first) = call(
        &app,
        json_req(
            "GET",
            "/api/public/posts/paged-comments/comments?limit=2",
            None,
            None,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(first["comments"].as_array().unwrap().len(), 2);
    let cursor = first["next_cursor"].as_i64().unwrap();
    assert!(first["comments"][0].get("author_email").is_none());
    assert!(first["comments"][0].get("ip_hash").is_none());
    let (_, second) = call(
        &app,
        json_req(
            "GET",
            &format!("/api/public/posts/paged-comments/comments?limit=2&after={cursor}"),
            None,
            None,
        ),
    )
    .await;
    assert_eq!(second["comments"].as_array().unwrap().len(), 1);
    assert_eq!(second["comments"][0]["author_name"], "Three");
    assert!(second["next_cursor"].is_null());
    let (_, admin) = call(
        &app,
        json_req(
            "GET",
            "/api/admin/comments?limit=1&q=two&status=approved",
            Some(&cookie),
            None,
        ),
    )
    .await;
    assert_eq!(admin["comments"].as_array().unwrap().len(), 1);
    assert_eq!(admin["comments"][0]["author_name"], "Two");
    assert!(admin["next_cursor"].is_null());
}
