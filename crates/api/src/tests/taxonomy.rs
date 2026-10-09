//! 分类和标签合并接口契约。

use super::{authed_cookie, call, json_req, test_state};
use crate::router::build_router;
use axum::http::StatusCode;
use axum::Router;
use serde_json::json;

#[tokio::test]
async fn category_crud() {
    let (state, _dir) = test_state().await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;

    let (status, v) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/categories",
            Some(&cookie),
            Some(json!({ "name": "Tech", "sort_order": 1 })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let id = v["id"].as_i64().unwrap();
    assert_eq!(v["slug"], json!("tech"));

    let (status, v) = call(
        &app,
        json_req("GET", "/api/admin/categories", Some(&cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["categories"].as_array().unwrap().len(), 1);

    let (status, v) = call(
        &app,
        json_req(
            "PUT",
            &format!("/api/admin/categories/{id}"),
            Some(&cookie),
            Some(json!({ "name": "Technology" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["name"], json!("Technology"));

    let (status, _) = call(
        &app,
        json_req(
            "DELETE",
            &format!("/api/admin/categories/{id}"),
            Some(&cookie),
            None,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = call(
        &app,
        json_req(
            "DELETE",
            &format!("/api/admin/categories/{id}"),
            Some(&cookie),
            None,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn tag_crud_and_merge() {
    let (state, _dir) = test_state().await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;

    async fn mk_tag(app: &Router, cookie: &str, name: &str) -> i64 {
        let (status, v) = call(
            app,
            json_req(
                "POST",
                "/api/admin/tags",
                Some(cookie),
                Some(json!({ "name": name })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
        v["id"].as_i64().unwrap()
    }
    let t1 = mk_tag(&app, &cookie, "rust").await;
    let t2 = mk_tag(&app, &cookie, "rust-lang").await;

    // 文章打上 t1
    let (status, v) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/posts",
            Some(&cookie),
            Some(json!({ "title": "t", "tags": [t1] })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let pid = v["id"].as_i64().unwrap();

    // 合并 t1 → t2
    let (status, _) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/tags/merge",
            Some(&cookie),
            Some(json!({ "from_id": t1, "to_id": t2 })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, v) = call(
        &app,
        json_req(
            "GET",
            &format!("/api/admin/posts/{pid}"),
            Some(&cookie),
            None,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["tags"].as_array().unwrap().len(), 1);
    assert_eq!(v["tags"][0]["id"], json!(t2));

    // 自合并 → 400
    let (status, _) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/tags/merge",
            Some(&cookie),
            Some(json!({ "from_id": t2, "to_id": t2 })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}
