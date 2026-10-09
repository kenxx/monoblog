use super::{new_album, new_photo, test_pool};
use crate::{albums::*, models::PhotoPatch, Error};

#[tokio::test]
async fn image_live_photo_and_video_round_trip_and_keep_static_covers() {
    let (pool, _directory) = test_pool().await;
    let album = create_album(&pool, &new_album("mixed media"))
        .await
        .unwrap();
    let legacy = create_photo(&pool, album.id, &new_photo("legacy.webp"))
        .await
        .unwrap();
    assert_eq!(legacy.media_type, "image");
    assert_eq!(legacy.original_url, "");
    assert_eq!(legacy.duration_ms, None);
    for kind in ["live_photo", "video"] {
        let mut input = new_photo(&format!("{kind}.webp"));
        input.thumb_url = Some(format!("/uploads/{kind}-thumb.webp"));
        input.media_type = Some(kind.into());
        input.original_url = Some(" /uploads/IMG.heic ".into());
        input.video_url = Some(" https://cdn.example/derived.mp4 ".into());
        input.motion_original_url = Some(" /uploads/IMG.mov ".into());
        input.duration_ms = Some(2975);
        let photo = create_photo(&pool, album.id, &input).await.unwrap();
        assert_eq!(photo.media_type, kind);
        assert_eq!(photo.original_url, "/uploads/IMG.heic");
        assert_eq!(photo.video_url, "https://cdn.example/derived.mp4");
        assert_eq!(photo.motion_original_url, "/uploads/IMG.mov");
        assert_eq!(photo.duration_ms, Some(2975));
        set_cover(&pool, album.id, photo.id).await.unwrap();
        let cover = list_albums(&pool).await.unwrap().remove(0);
        assert_eq!(cover.cover_url, input.thumb_url);
        let patched = update_photo(
            &pool,
            photo.id,
            &PhotoPatch {
                caption: Some("caption updated".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap()
        .unwrap();
        assert_eq!(patched.video_url, photo.video_url);
        assert_eq!(patched.media_type, kind);
        assert_eq!(patched.motion_original_url, photo.motion_original_url);
    }
    assert_eq!(list_photos(&pool, album.id).await.unwrap().len(), 3);
}

#[tokio::test]
async fn invalid_media_is_rejected_before_any_photo_is_inserted() {
    let (pool, _directory) = test_pool().await;
    let album = create_album(&pool, &new_album("invalid")).await.unwrap();
    for field in [
        "media_type",
        "video_url",
        "original_url",
        "motion_original_url",
        "duration_ms",
    ] {
        let mut input = new_photo("invalid.webp");
        match field {
            "media_type" => input.media_type = Some("audio".into()),
            "video_url" => {
                input.media_type = Some("video".into());
                input.video_url = Some("javascript:alert(1)".into());
            }
            "original_url" => {
                input.original_url = Some("https://user:secret@example.com/a.jpg".into())
            }
            "motion_original_url" => {
                input.motion_original_url = Some("//example.com/video.mov".into())
            }
            "duration_ms" => input.duration_ms = Some(-1),
            _ => unreachable!(),
        }
        assert!(
            matches!(
                create_photo(&pool, album.id, &input).await,
                Err(Error::InvalidInput(_))
            ),
            "{field}"
        );
    }
    for kind in ["video", "live_photo"] {
        let mut input = new_photo("invalid.webp");
        input.media_type = Some(kind.into());
        assert!(matches!(
            create_photo(&pool, album.id, &input).await,
            Err(Error::InvalidInput(_))
        ));
    }
    assert!(list_photos(&pool, album.id).await.unwrap().is_empty());
}

#[tokio::test]
async fn new_media_urls_match_renderer_safety_rules_without_changing_legacy_poster_urls() {
    let (pool, _directory) = test_pool().await;
    let album = create_album(&pool, &new_album("URL validation"))
        .await
        .unwrap();
    for field in ["original_url", "video_url", "motion_original_url"] {
        for value in [
            "clip.mp4",
            "./a.heic",
            "../a.heic",
            "//evil.example/file",
            "/%2Fevil.example/file",
            "/uploads\\file",
            "/uploads/%5Cfile",
            "/uploads/%0afile",
            "/uploads/%7Ffile",
            "/uploads/%C2%85file",
            "/uploads/%",
            "/uploads/%2",
            "/uploads/%GG",
            "/uploads/%FF",
            "/uploads/%C0%AF",
            "/uploads/%ED%A0%80",
            "javascript:alert(1)",
            "data:video/mp4;base64,a",
            "blob:https://example.com/id",
            "https://user:password@example.com/file",
        ] {
            let mut input = new_photo("invalid.webp");
            match field {
                "original_url" => input.original_url = Some(value.into()),
                "video_url" => input.video_url = Some(value.into()),
                "motion_original_url" => input.motion_original_url = Some(value.into()),
                _ => unreachable!(),
            }
            let error = create_photo(&pool, album.id, &input).await.unwrap_err();
            assert!(
                matches!(&error, Error::InvalidInput(message) if message.contains("root-relative URL")),
                "{field}: {value}: {error}"
            );
        }
    }
    assert!(list_photos(&pool, album.id).await.unwrap().is_empty());
    for value in [
        "/uploads/photo%20one.heic",
        "/uploads/%E7%85%A7%E7%89%87.heic",
        "https://cdn.example/a.heic?size=large",
        "HTTPS://cdn.example/a.mov",
    ] {
        let mut input = new_photo("valid.webp");
        input.url = "legacy/poster.webp".into();
        input.original_url = Some(value.into());
        input.video_url = Some(value.into());
        input.motion_original_url = Some(value.into());
        let saved = create_photo(&pool, album.id, &input).await.unwrap();
        assert_eq!(saved.url, "legacy/poster.webp");
        assert_eq!(saved.original_url, value);
        assert_eq!(saved.video_url, value);
        assert_eq!(saved.motion_original_url, value);
    }
}

#[tokio::test]
async fn new_media_duration_uses_the_renderer_safe_integer_range() {
    const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;
    let (pool, _directory) = test_pool().await;
    let album = create_album(&pool, &new_album("safe duration"))
        .await
        .unwrap();
    for duration in [-1, MAX_SAFE_INTEGER + 1, i64::MAX] {
        let mut input = new_photo("invalid.webp");
        input.duration_ms = Some(duration);
        assert!(matches!(
            create_photo(&pool, album.id, &input).await,
            Err(Error::InvalidInput(_))
        ));
    }
    assert!(list_photos(&pool, album.id).await.unwrap().is_empty());
    for duration in [None, Some(0), Some(125_000), Some(MAX_SAFE_INTEGER)] {
        let mut input = new_photo("valid.webp");
        input.duration_ms = duration;
        assert_eq!(
            create_photo(&pool, album.id, &input)
                .await
                .unwrap()
                .duration_ms,
            duration
        );
    }
}

#[tokio::test]
async fn album_media_migration_preserves_legacy_photos_and_enforces_sql_constraints() {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    for schema in [
        include_str!("../../../migrations/0001_init.sql"),
        include_str!("../../../migrations/0002_p2.sql"),
    ] {
        sqlx::raw_sql(schema).execute(&pool).await.unwrap();
    }
    sqlx::raw_sql("INSERT INTO albums (name, slug, created_at, updated_at) VALUES ('old', 'old', 'date', 'date'); INSERT INTO photos (album_id,s3_key,url,created_at) VALUES (1,'old.jpg','/uploads/old.jpg','date');").execute(&pool).await.unwrap();
    sqlx::raw_sql(include_str!("../../../migrations/0007_album_media.sql"))
        .execute(&pool)
        .await
        .unwrap();
    let photo = get_photo(&pool, 1).await.unwrap().unwrap();
    assert_eq!(photo.url, "/uploads/old.jpg");
    assert_eq!(photo.media_type, "image");
    assert_eq!(photo.original_url, "");
    assert_eq!(photo.video_url, "");
    assert_eq!(photo.motion_original_url, "");
    assert_eq!(photo.duration_ms, None);
    for update in [
        "UPDATE photos SET media_type = 'audio' WHERE id = 1",
        "UPDATE photos SET duration_ms = -1 WHERE id = 1",
    ] {
        assert!(sqlx::query(update).execute(&pool).await.is_err());
    }
}

#[test]
fn legacy_json_defaults_to_image_and_photo_patch_cannot_retag_media() {
    let new: crate::models::NewPhoto = serde_json::from_value(
        serde_json::json!({"s3_key":"image.jpg","url":"/uploads/image.jpg"}),
    )
    .unwrap();
    assert!(new.media_type.is_none());
    let old: crate::models::Photo = serde_json::from_value(serde_json::json!({
        "id":1,"album_id":1,"s3_key":"old.jpg","url":"/uploads/old.jpg","thumb_url":"",
        "caption":"old image","taken_at":null,"sort_order":0,"created_at":"date"
    }))
    .unwrap();
    assert_eq!(old.media_type, "image");
    assert_eq!(old.original_url, "");
    assert_eq!(old.video_url, "");
    assert_eq!(old.duration_ms, None);
    for key in [
        "media_type",
        "original_url",
        "video_url",
        "motion_original_url",
        "duration_ms",
    ] {
        assert!(
            serde_json::from_value::<PhotoPatch>(serde_json::json!({key:"replacement"})).is_err(),
            "{key}"
        );
    }
}
