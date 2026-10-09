//! 媒体上传登记及相册封面接口契约。

use super::environment::{S3Environment, S3_ENV_LOCK};
use super::{authed_cookie, call, json_req, test_state};
use crate::router::build_router;
use axum::http::StatusCode;
use serde_json::json;

#[tokio::test]
async fn media_sign_defaults_to_local_storage_and_complete() {
    let _environment_lock = S3_ENV_LOCK.lock().await;
    let _environment = S3Environment::cleared();
    let (state, _dir) = test_state().await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;

    // 未配 S3 默认落本地，通过当前管理员会话上传。
    let (status, v) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/media/sign",
            Some(&cookie),
            Some(json!({ "filename": "pic.png", "content_type": "image/png", "kind": "image" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(v["upload_url"]
        .as_str()
        .unwrap()
        .starts_with("/api/admin/media/local/media/"));
    assert_eq!(
        v["public_url"],
        format!("/uploads/{}", v["key"].as_str().unwrap())
    );
    assert_eq!(v["expires_in"], 0);

    // 登记不需要 S3 凭证 → 201
    let (status, v) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/media/complete",
            Some(&cookie),
            Some(json!({
                "key": "media/2026/10/ab-pic.png",
                "url": "https://cdn.example/media/2026/10/ab-pic.png",
                "kind": "image",
                "size": 42
            })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(v["s3_key"], json!("media/2026/10/ab-pic.png"));

    // kind 非法 → 400
    let (status, _) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/media/complete",
            Some(&cookie),
            Some(json!({ "key": "k", "url": "u", "kind": "video" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn album_photo_cover_flow() {
    let (state, _dir) = test_state().await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;

    let (status, v) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/albums",
            Some(&cookie),
            Some(json!({ "name": "旅行" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let aid = v["id"].as_i64().unwrap();

    let mut photo_ids = vec![];
    for (i, key) in ["a/1.jpg", "a/2.jpg"].iter().enumerate() {
        let (status, v) = call(
            &app,
            json_req(
                "POST",
                &format!("/api/admin/albums/{aid}/photos"),
                Some(&cookie),
                Some(json!({
                    "s3_key": key,
                    "url": format!("https://cdn.example/{key}"),
                    "caption": format!("p{i}"),
                    "sort_order": i as i64
                })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
        photo_ids.push(v["id"].as_i64().unwrap());
    }

    let (status, v) = call(
        &app,
        json_req(
            "GET",
            &format!("/api/admin/albums/{aid}/photos"),
            Some(&cookie),
            None,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["photos"].as_array().unwrap().len(), 2);

    // 设封面
    let (status, v) = call(
        &app,
        json_req(
            "POST",
            &format!("/api/admin/albums/{aid}/cover"),
            Some(&cookie),
            Some(json!({ "photo_id": photo_ids[0] })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["cover_photo_id"], json!(photo_ids[0]));

    // 改说明
    let (status, v) = call(
        &app,
        json_req(
            "PUT",
            &format!("/api/admin/photos/{}", photo_ids[1]),
            Some(&cookie),
            Some(json!({ "caption": "新说明" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["caption"], json!("新说明"));

    // 相册列表带 photo_count
    let (status, v) = call(
        &app,
        json_req("GET", "/api/admin/albums", Some(&cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["albums"][0]["photo_count"], json!(2));
}
