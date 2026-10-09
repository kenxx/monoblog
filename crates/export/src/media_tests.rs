use super::snapshot_json;
use monoblog_core::{
    albums, db,
    models::{NewAlbum, NewPhoto},
};

#[tokio::test]
async fn album_media_export_keeps_v2_and_poster_original_and_motion_urls() {
    let directory = tempfile::tempdir().unwrap();
    let pool = db::connect(&format!("sqlite:{}/test.db", directory.path().display()))
        .await
        .unwrap();
    let album = albums::create_album(
        &pool,
        &NewAlbum {
            name: "Media".into(),
            slug: None,
            description: None,
            sort_order: None,
        },
    )
    .await
    .unwrap();
    for kind in ["image", "live_photo", "video"] {
        let value = serde_json::json!({"s3_key":format!("{kind}.webp"),"url":format!("/uploads/{kind}.webp"),"thumb_url":format!("/uploads/{kind}-thumb.webp"),"media_type":kind,"original_url":"/uploads/original.heic","video_url":if kind == "image" {""} else {"/uploads/derived.mp4"},"motion_original_url":if kind == "live_photo" {"/uploads/original.mov"} else {""},"duration_ms":if kind == "image" {None} else {Some(2975)}});
        let input: NewPhoto = serde_json::from_value(value).unwrap();
        albums::create_photo(&pool, album.id, &input).await.unwrap();
    }
    let document: serde_json::Value =
        serde_json::from_slice(&snapshot_json(&pool).await.unwrap()).unwrap();
    assert_eq!(document["version"], 2);
    let photos = document["albums"][0]["photos"].as_array().unwrap();
    assert_eq!(photos.len(), 3);
    for (photo, kind) in photos.iter().zip(["image", "live_photo", "video"]) {
        assert_eq!(photo["mediaType"], kind);
        assert_eq!(photo["url"], format!("/uploads/{kind}.webp"));
        assert_eq!(photo["thumbUrl"], format!("/uploads/{kind}-thumb.webp"));
        assert_eq!(photo["originalUrl"], "/uploads/original.heic");
        assert!(photo.get("media_type").is_none());
        if kind == "image" {
            assert!(photo["durationMs"].is_null());
            assert_eq!(photo["videoUrl"], "");
        } else {
            assert_eq!(photo["durationMs"], 2975);
            assert_eq!(photo["videoUrl"], "/uploads/derived.mp4");
        }
        assert_eq!(
            photo["motionOriginalUrl"],
            if kind == "live_photo" {
                "/uploads/original.mov"
            } else {
                ""
            }
        );
    }
}

#[tokio::test]
async fn album_cover_uses_static_thumbnail_for_default_and_selected_animated_photos() {
    let directory = tempfile::tempdir().unwrap();
    let pool = db::connect(&format!("sqlite:{}/test.db", directory.path().display()))
        .await
        .unwrap();
    let album = albums::create_album(
        &pool,
        &NewAlbum {
            name: "Animation covers".into(),
            slug: None,
            description: None,
            sort_order: None,
        },
    )
    .await
    .unwrap();
    let mut photos = Vec::new();
    for (url, thumb_url) in [
        ("/uploads/first.gif", "/uploads/first-thumb.webp"),
        ("/uploads/legacy.jpg", ""),
        ("/uploads/selected.apng", "/uploads/selected-thumb.webp"),
    ] {
        let input: NewPhoto = serde_json::from_value(serde_json::json!({
            "s3_key": url,
            "url": url,
            "thumb_url": thumb_url,
        }))
        .unwrap();
        photos.push(albums::create_photo(&pool, album.id, &input).await.unwrap());
    }
    let document: serde_json::Value =
        serde_json::from_slice(&snapshot_json(&pool).await.unwrap()).unwrap();
    let exported = &document["albums"][0];
    assert_eq!(exported["coverUrl"], "/uploads/first-thumb.webp");
    assert_eq!(exported["photoCount"], 3);
    assert_eq!(exported["photos"][0]["url"], "/uploads/first.gif");

    albums::set_cover(&pool, album.id, photos[2].id)
        .await
        .unwrap();
    let document: serde_json::Value =
        serde_json::from_slice(&snapshot_json(&pool).await.unwrap()).unwrap();
    assert_eq!(
        document["albums"][0]["coverUrl"],
        "/uploads/selected-thumb.webp"
    );
    assert_eq!(
        document["albums"][0]["photos"][2]["url"],
        "/uploads/selected.apng"
    );

    // 显式封面与默认首图都兼容旧照片的空缩略图。
    albums::set_cover(&pool, album.id, photos[1].id)
        .await
        .unwrap();
    let document: serde_json::Value =
        serde_json::from_slice(&snapshot_json(&pool).await.unwrap()).unwrap();
    assert_eq!(document["albums"][0]["coverUrl"], "/uploads/legacy.jpg");
    let legacy_input: NewAlbum =
        serde_json::from_value(serde_json::json!({ "name": "Legacy cover" })).unwrap();
    let legacy_album = albums::create_album(&pool, &legacy_input).await.unwrap();
    let input: NewPhoto = serde_json::from_value(serde_json::json!({
        "s3_key": "old.jpg", "url": "/uploads/old.jpg"
    }))
    .unwrap();
    albums::create_photo(&pool, legacy_album.id, &input)
        .await
        .unwrap();
    let document: serde_json::Value =
        serde_json::from_slice(&snapshot_json(&pool).await.unwrap()).unwrap();
    assert_eq!(document["albums"][1]["coverUrl"], "/uploads/old.jpg");
    assert_eq!(document["albums"][1]["photoCount"], 1);
}
