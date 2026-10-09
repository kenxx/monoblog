use super::*;
use crate::db;

mod media;

async fn test_pool() -> (SqlitePool, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let url = format!("sqlite:{}/test.db", dir.path().display());
    let pool = db::connect(&url).await.unwrap();
    (pool, dir)
}

fn new_album(name: &str) -> NewAlbum {
    NewAlbum {
        name: name.into(),
        slug: None,
        description: None,
        sort_order: None,
    }
}

fn new_photo(key: &str) -> NewPhoto {
    NewPhoto {
        s3_key: key.into(),
        url: format!("https://cdn.example/{key}"),
        thumb_url: None,
        media_type: None,
        original_url: None,
        video_url: None,
        motion_original_url: None,
        duration_ms: None,
        caption: None,
        taken_at: None,
        sort_order: None,
    }
}

#[tokio::test]
async fn album_list_resolves_covers_without_changing_photo_counts() {
    let (pool, _dir) = test_pool().await;
    let album = create_album(&pool, &new_album("covers")).await.unwrap();
    create_album(&pool, &new_album("empty")).await.unwrap();
    let mut thumb_input = new_photo("cover.jpg");
    thumb_input.thumb_url = Some("/uploads/cover-thumb.jpg".into());
    let thumbnail = create_photo(&pool, album.id, &thumb_input).await.unwrap();
    let no_thumbnail = create_photo(&pool, album.id, &new_photo("original.jpg"))
        .await
        .unwrap();
    let mut empty_input = new_photo("empty-thumb.jpg");
    empty_input.thumb_url = Some(String::new());
    let empty_thumbnail = create_photo(&pool, album.id, &empty_input).await.unwrap();

    let items = list_albums(&pool).await.unwrap();
    assert_eq!(items.len(), 2);
    assert_eq!(items[1].photo_count, 0);
    assert_eq!(items[1].cover_url, None);
    let item = &items[0];
    assert_eq!(item.photo_count, 3);
    assert_eq!(item.cover_url, None);

    set_cover(&pool, album.id, thumbnail.id).await.unwrap();
    let item = list_albums(&pool).await.unwrap().remove(0);
    assert_eq!(item.cover_url.as_deref(), Some("/uploads/cover-thumb.jpg"));
    assert_eq!(item.photo_count, 3);
    assert_eq!(
        serde_json::to_value(&item).unwrap()["cover_url"],
        "/uploads/cover-thumb.jpg"
    );

    for photo in [&no_thumbnail, &empty_thumbnail] {
        set_cover(&pool, album.id, photo.id).await.unwrap();
        let item = list_albums(&pool).await.unwrap().remove(0);
        assert_eq!(item.cover_url.as_deref(), Some(photo.url.as_str()));
        assert_eq!(item.photo_count, 3);
    }

    delete_photo(&pool, empty_thumbnail.id).await.unwrap();
    let item = list_albums(&pool).await.unwrap().remove(0);
    assert_eq!(item.cover_photo_id, None);
    assert_eq!(item.cover_url, None);
    assert_eq!(item.photo_count, 2);
}

#[tokio::test]
async fn album_list_does_not_expose_another_albums_cover() {
    let (pool, _dir) = test_pool().await;
    let album = create_album(&pool, &new_album("owner")).await.unwrap();
    let other = create_album(&pool, &new_album("other")).await.unwrap();
    for key in ["first.jpg", "second.jpg"] {
        create_photo(&pool, album.id, &new_photo(key))
            .await
            .unwrap();
    }
    let foreign_photo = create_photo(&pool, other.id, &new_photo("foreign.jpg"))
        .await
        .unwrap();
    set_cover(&pool, other.id, foreign_photo.id).await.unwrap();
    // Simulate legacy/corrupt ownership: the FK only checks the photo exists.
    sqlx::query("UPDATE albums SET cover_photo_id = ? WHERE id = ?")
        .bind(foreign_photo.id)
        .bind(album.id)
        .execute(&pool)
        .await
        .unwrap();

    let items = list_albums(&pool).await.unwrap();
    assert_eq!(items.len(), 2);
    assert_eq!(items[0].id, album.id);
    assert_eq!(items[0].cover_photo_id, Some(foreign_photo.id));
    assert_eq!(items[0].cover_url, None);
    assert_eq!(items[0].photo_count, 2);
    assert_eq!(
        items[1].cover_url.as_deref(),
        Some(foreign_photo.url.as_str())
    );
    assert_eq!(items[1].photo_count, 1);
}

#[tokio::test]
async fn album_list_falls_back_for_a_nullable_legacy_thumbnail() {
    // Current migrations normalize absent thumbnails to ''. A standalone
    // in-memory legacy schema also checks SQL NULL without altering migrations.
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    sqlx::raw_sql(
        "CREATE TABLE albums (
            id INTEGER PRIMARY KEY, name TEXT, slug TEXT, description TEXT,
            cover_photo_id INTEGER, sort_order INTEGER, created_at TEXT, updated_at TEXT
         );
         CREATE TABLE photos (
            id INTEGER PRIMARY KEY, album_id INTEGER, url TEXT, thumb_url TEXT
         );
         INSERT INTO albums VALUES (1, 'legacy', 'legacy', '', 10, 0, '2026-10-04', '2026-10-04');
         INSERT INTO photos VALUES (10, 1, '/uploads/original.jpg', NULL);
         INSERT INTO photos VALUES (11, 1, '/uploads/another.jpg', '');",
    )
    .execute(&pool)
    .await
    .unwrap();

    let item = list_albums(&pool).await.unwrap().remove(0);
    assert_eq!(item.cover_url.as_deref(), Some("/uploads/original.jpg"));
    assert_eq!(item.photo_count, 2);

    sqlx::query("UPDATE albums SET cover_photo_id = 999 WHERE id = 1")
        .execute(&pool)
        .await
        .unwrap();
    let item = list_albums(&pool).await.unwrap().remove(0);
    assert_eq!(item.cover_url, None);
    assert_eq!(item.photo_count, 2);
}

#[tokio::test]
async fn photo_dates_reject_invalid_values_and_allow_clearing() {
    let (pool, _dir) = test_pool().await;
    let album = create_album(&pool, &new_album("dates")).await.unwrap();
    let mut input = new_photo("date.jpg");
    input.taken_at = Some("昨天".into());
    assert!(matches!(
        create_photo(&pool, album.id, &input).await,
        Err(Error::InvalidInput(_))
    ));
    input.taken_at = Some("2026-10-04T00:00:00Z".into());
    let photo = create_photo(&pool, album.id, &input).await.unwrap();
    let bad = PhotoPatch {
        taken_at: Some(Some("invalid".into())),
        ..Default::default()
    };
    assert!(matches!(
        update_photo(&pool, photo.id, &bad).await,
        Err(Error::InvalidInput(_))
    ));
    let clear = PhotoPatch {
        taken_at: Some(None),
        ..Default::default()
    };
    assert_eq!(
        update_photo(&pool, photo.id, &clear)
            .await
            .unwrap()
            .unwrap()
            .taken_at,
        None
    );
}

#[tokio::test]
async fn moving_a_cover_photo_clears_the_old_album_cover() {
    let (pool, _dir) = test_pool().await;
    let old = create_album(&pool, &new_album("old")).await.unwrap();
    let new = create_album(&pool, &new_album("new")).await.unwrap();
    let photo = create_photo(&pool, old.id, &new_photo("cover.jpg"))
        .await
        .unwrap();
    set_cover(&pool, old.id, photo.id).await.unwrap();
    update_photo(
        &pool,
        photo.id,
        &PhotoPatch {
            album_id: Some(new.id),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(
        get_album(&pool, old.id)
            .await
            .unwrap()
            .unwrap()
            .cover_photo_id,
        None
    );
    assert_eq!(list_photos(&pool, new.id).await.unwrap()[0].id, photo.id);
}

#[tokio::test]
async fn unsafe_photo_and_thumbnail_urls_are_rejected() {
    let (pool, _dir) = test_pool().await;
    let album = create_album(&pool, &new_album("safe")).await.unwrap();
    for url in [
        "javascript:alert(1)",
        "data:text/html,hello",
        "//evil.example/image.png",
    ] {
        let mut input = new_photo("image.png");
        input.url = url.into();
        assert!(matches!(
            create_photo(&pool, album.id, &input).await,
            Err(Error::InvalidInput(_))
        ));
        input.url = "/media/image.png".into();
        input.thumb_url = Some(url.into());
        assert!(matches!(
            create_photo(&pool, album.id, &input).await,
            Err(Error::InvalidInput(_))
        ));
    }
    let mut input = new_photo("image.png");
    input.url = "/media/image.png".into();
    input.thumb_url = Some(String::new());
    assert!(create_photo(&pool, album.id, &input).await.is_ok());
}

#[tokio::test]
async fn album_photo_flow() {
    let (pool, _dir) = test_pool().await;
    let album = create_album(&pool, &new_album("2026 旅行")).await.unwrap();

    let mut p1 = new_photo("album/a/1.jpg");
    p1.sort_order = Some(2);
    p1.caption = Some("第一张".into());
    let ph1 = create_photo(&pool, album.id, &p1).await.unwrap();
    let mut p2 = new_photo("album/a/2.jpg");
    p2.sort_order = Some(1);
    let ph2 = create_photo(&pool, album.id, &p2).await.unwrap();

    // sort_order 排序
    let photos = list_photos(&pool, album.id).await.unwrap();
    assert_eq!(photos[0].id, ph2.id);
    assert_eq!(photos[1].id, ph1.id);

    let albums = list_albums(&pool).await.unwrap();
    assert_eq!(albums[0].photo_count, 2);

    // 设封面
    let album = set_cover(&pool, album.id, ph1.id).await.unwrap().unwrap();
    assert_eq!(album.cover_photo_id, Some(ph1.id));

    // 跨相册设封面报错
    let other = create_album(&pool, &new_album("日常")).await.unwrap();
    assert!(matches!(
        set_cover(&pool, other.id, ph1.id).await,
        Err(Error::InvalidInput(_))
    ));

    // 改说明 + 移动相册
    let patch = PhotoPatch {
        caption: Some("新说明".into()),
        taken_at: Some(Some("2026-05-01T00:00:00Z".into())),
        album_id: Some(other.id),
        ..Default::default()
    };
    let moved = update_photo(&pool, ph2.id, &patch).await.unwrap().unwrap();
    assert_eq!(moved.caption, "新说明");
    assert_eq!(moved.taken_at.as_deref(), Some("2026-05-01T00:00:00Z"));
    assert_eq!(moved.album_id, other.id);

    // 删除封面照片 → 封面置空
    assert!(delete_photo(&pool, ph1.id).await.unwrap());
    let album = get_album(&pool, album.id).await.unwrap().unwrap();
    assert_eq!(album.cover_photo_id, None);

    // 删除相册 → 照片级联
    assert!(delete_album(&pool, other.id).await.unwrap());
    assert!(get_photo(&pool, ph2.id).await.unwrap().is_none());

    // 不存在的相册/照片
    assert!(matches!(
        create_photo(&pool, 99999, &new_photo("x")).await,
        Err(Error::InvalidInput(_))
    ));
    assert!(update_photo(&pool, 99999, &PhotoPatch::default())
        .await
        .unwrap()
        .is_none());
    assert!(!delete_photo(&pool, 99999).await.unwrap());
}
