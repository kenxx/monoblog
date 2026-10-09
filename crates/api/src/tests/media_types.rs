//! 相册原件、海报和播放派生件的 HTTP 登记/查询契约。

use super::{authed_cookie, call, json_req, test_state};
use crate::router::build_router;
use axum::http::StatusCode;
use serde_json::json;

#[tokio::test]
async fn album_media_registers_derived_and_original_urls_without_changing_patch_type() {
    let (state, _directory) = test_state().await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;
    let (_, album) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/albums",
            Some(&cookie),
            Some(json!({"name":"媒体"})),
        ),
    )
    .await;
    let id = album["id"].as_i64().unwrap();
    let uri = format!("/api/admin/albums/{id}/photos");
    let input = json!({"s3_key":"album/original.heic","url":"/uploads/poster.webp","thumb_url":"/uploads/thumb.webp","caption":"original caption"});
    let (status, legacy) = call(
        &app,
        json_req("POST", &uri, Some(&cookie), Some(input.clone())),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(legacy["media_type"], "image");
    assert_eq!(legacy["original_url"], "");
    assert!(legacy["duration_ms"].is_null());

    let mut live = input.clone();
    live["media_type"] = "live_photo".into();
    assert_eq!(
        call(
            &app,
            json_req("POST", &uri, Some(&cookie), Some(live.clone()))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    live["video_url"] = "/uploads/play.mp4".into();
    live["original_url"] = " /uploads/original.heic ".into();
    live["motion_original_url"] = "/uploads/original.mov".into();
    live["duration_ms"] = 2975.into();
    let (status, photo) = call(
        &app,
        json_req("POST", &uri, Some(&cookie), Some(live.clone())),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(photo["original_url"], "/uploads/original.heic");
    assert_eq!(photo["motion_original_url"], "/uploads/original.mov");
    assert_eq!(photo["duration_ms"], 2975);
    live["media_type"] = "video".into();
    live["original_url"] = "/uploads/original.mov".into();
    live["motion_original_url"] = "".into();
    assert_eq!(
        call(
            &app,
            json_req("POST", &uri, Some(&cookie), Some(live.clone()))
        )
        .await
        .0,
        StatusCode::CREATED
    );
    live["video_url"] = "data:video/mp4,invalid".into();
    assert_eq!(
        call(&app, json_req("POST", &uri, Some(&cookie), Some(live)))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );

    let photo_uri = format!("/api/admin/photos/{}", photo["id"]);
    let (status, _) = call(
        &app,
        json_req(
            "PUT",
            &photo_uri,
            Some(&cookie),
            Some(json!({"caption":"must not save","media_type":"image"})),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (_, photos) = call(&app, json_req("GET", &uri, Some(&cookie), None)).await;
    assert_eq!(photos["photos"].as_array().unwrap().len(), 3);
    let unchanged = photos["photos"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["id"] == photo["id"])
        .unwrap();
    assert_eq!(unchanged["caption"], "original caption");
    let (status, updated) = call(
        &app,
        json_req(
            "PUT",
            &photo_uri,
            Some(&cookie),
            Some(json!({"caption":"updated"})),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(updated["media_type"], "live_photo");
    assert_eq!(updated["video_url"], "/uploads/play.mp4");
    assert_eq!(updated["motion_original_url"], "/uploads/original.mov");
    assert_eq!(updated["duration_ms"], 2975);
    assert_eq!(
        call(
            &app,
            json_req(
                "POST",
                &format!("/api/admin/albums/{id}/cover"),
                Some(&cookie),
                Some(json!({"photo_id":photo["id"]}))
            )
        )
        .await
        .0,
        StatusCode::OK
    );
    let (_, albums) = call(
        &app,
        json_req("GET", "/api/admin/albums", Some(&cookie), None),
    )
    .await;
    assert_eq!(albums["albums"][0]["cover_url"], "/uploads/thumb.webp");
    assert_eq!(albums["albums"][0]["photo_count"], 3);
}
