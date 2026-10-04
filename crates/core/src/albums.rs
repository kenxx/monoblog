//! 相册 / 照片管理：建册、照片登记、排序、设封面、删除。
//!
//! 照片本体已直传 S3，这里只登记元数据。删除相册时其照片一并删除；
//! 删除照片时，若有相册拿它当封面则封面置空（外键语义在 Rust 侧显式执行）。

use crate::models::{Album, AlbumPatch, AlbumWithCount, NewAlbum, NewPhoto, Photo, PhotoPatch};
use crate::slug::{slugify, valid_slug};
use crate::{utc_now_iso, Error};
use sqlx::SqlitePool;

async fn slug_exists(pool: &SqlitePool, slug: &str) -> Result<bool, Error> {
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM albums WHERE slug = ?")
        .bind(slug)
        .fetch_one(pool)
        .await?;
    Ok(n > 0)
}

async fn unique_slug(pool: &SqlitePool, base: &str) -> Result<String, Error> {
    if !slug_exists(pool, base).await? {
        return Ok(base.to_string());
    }
    for n in 2..1000 {
        let cand = format!("{base}-{n}");
        if !slug_exists(pool, &cand).await? {
            return Ok(cand);
        }
    }
    Err(Error::InvalidInput("cannot find a unique slug".into()))
}

// ---------- 相册 ----------

/// 新建相册。
pub async fn create_album(pool: &SqlitePool, input: &NewAlbum) -> Result<Album, Error> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err(Error::InvalidInput("name must not be empty".into()));
    }
    let base_slug = match &input.slug {
        Some(s) => {
            let s = s.trim().to_lowercase();
            if !valid_slug(&s) {
                return Err(Error::InvalidInput("invalid slug".into()));
            }
            s
        }
        None => slugify(name, "album"),
    };
    let slug = unique_slug(pool, &base_slug).await?;
    let sort_order = input.sort_order.unwrap_or(0);
    if sort_order < 0 {
        return Err(Error::InvalidInput("sort_order must be >= 0".into()));
    }

    let now = utc_now_iso();
    let result = sqlx::query(
        "INSERT INTO albums (name, slug, description, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(name)
    .bind(&slug)
    .bind(input.description.clone().unwrap_or_default())
    .bind(sort_order)
    .bind(&now)
    .bind(&now)
    .execute(pool)
    .await?;
    get_album(pool, result.last_insert_rowid())
        .await?
        .ok_or(Error::InvalidInput("album vanished after insert".into()))
}

/// 按 id 取相册。
pub async fn get_album(pool: &SqlitePool, id: i64) -> Result<Option<Album>, Error> {
    let a = sqlx::query_as::<_, Album>("SELECT * FROM albums WHERE id = ?")
        .bind(id)
        .fetch_optional(pool)
        .await?;
    Ok(a)
}

/// 相册列表（附照片数），按 sort_order、id 排序。
pub async fn list_albums(pool: &SqlitePool) -> Result<Vec<AlbumWithCount>, Error> {
    let rows = sqlx::query_as::<_, AlbumWithCount>(
        "SELECT a.id, a.name, a.slug, a.description, a.cover_photo_id, a.sort_order,
                a.created_at, a.updated_at, COUNT(p.id) AS photo_count
         FROM albums a LEFT JOIN photos p ON p.album_id = a.id
         GROUP BY a.id ORDER BY a.sort_order, a.id",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

/// 更新相册（改名 / 改 slug / 改描述 / 改排序）。
pub async fn update_album(
    pool: &SqlitePool,
    id: i64,
    patch: &AlbumPatch,
) -> Result<Option<Album>, Error> {
    if get_album(pool, id).await?.is_none() {
        return Ok(None);
    }
    if let Some(n) = &patch.name {
        if n.trim().is_empty() {
            return Err(Error::InvalidInput("name must not be empty".into()));
        }
    }
    if let Some(s) = &patch.slug {
        let s = s.trim().to_lowercase();
        if !valid_slug(&s) {
            return Err(Error::InvalidInput("invalid slug".into()));
        }
        let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM albums WHERE slug = ? AND id != ?")
            .bind(&s)
            .bind(id)
            .fetch_one(pool)
            .await?;
        if n > 0 {
            return Err(Error::InvalidInput("slug already exists".into()));
        }
    }
    if let Some(o) = patch.sort_order {
        if o < 0 {
            return Err(Error::InvalidInput("sort_order must be >= 0".into()));
        }
    }

    let mut sets: Vec<&str> = vec!["updated_at = ?"];
    if patch.name.is_some() {
        sets.push("name = ?");
    }
    if patch.slug.is_some() {
        sets.push("slug = ?");
    }
    if patch.description.is_some() {
        sets.push("description = ?");
    }
    if patch.sort_order.is_some() {
        sets.push("sort_order = ?");
    }
    let sql = format!("UPDATE albums SET {} WHERE id = ?", sets.join(", "));
    let mut q = sqlx::query(&sql).bind(utc_now_iso());
    if let Some(n) = &patch.name {
        q = q.bind(n.trim());
    }
    if let Some(s) = &patch.slug {
        q = q.bind(s.trim().to_lowercase());
    }
    if let Some(d) = &patch.description {
        q = q.bind(d);
    }
    if let Some(o) = patch.sort_order {
        q = q.bind(o);
    }
    q.bind(id).execute(pool).await?;
    get_album(pool, id).await
}

/// 删除相册：其照片一并删除（硬删除）。
pub async fn delete_album(pool: &SqlitePool, id: i64) -> Result<bool, Error> {
    sqlx::query("DELETE FROM photos WHERE album_id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    let result = sqlx::query("DELETE FROM albums WHERE id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    Ok(result.rows_affected() > 0)
}

/// 设为封面：photo 必须属于该相册。
pub async fn set_cover(
    pool: &SqlitePool,
    album_id: i64,
    photo_id: i64,
) -> Result<Option<Album>, Error> {
    let photo = match get_photo(pool, photo_id).await? {
        Some(p) => p,
        None => return Err(Error::InvalidInput(format!("photo {photo_id} not found"))),
    };
    if photo.album_id != album_id {
        return Err(Error::InvalidInput(
            "photo does not belong to this album".into(),
        ));
    }
    if get_album(pool, album_id).await?.is_none() {
        return Ok(None);
    }
    let now = utc_now_iso();
    sqlx::query("UPDATE albums SET cover_photo_id = ?, updated_at = ? WHERE id = ?")
        .bind(photo_id)
        .bind(&now)
        .bind(album_id)
        .execute(pool)
        .await?;
    get_album(pool, album_id).await
}

// ---------- 照片 ----------

/// 登记一张照片（归属某相册）。
pub async fn create_photo(
    pool: &SqlitePool,
    album_id: i64,
    input: &NewPhoto,
) -> Result<Photo, Error> {
    if get_album(pool, album_id).await?.is_none() {
        return Err(Error::InvalidInput(format!("album {album_id} not found")));
    }
    let s3_key = input.s3_key.trim();
    if s3_key.is_empty() {
        return Err(Error::InvalidInput("s3_key must not be empty".into()));
    }
    let url = input.url.trim();
    if url.is_empty() {
        return Err(Error::InvalidInput("url must not be empty".into()));
    }
    let sort_order = input.sort_order.unwrap_or(0);
    if sort_order < 0 {
        return Err(Error::InvalidInput("sort_order must be >= 0".into()));
    }

    let now = utc_now_iso();
    let result = sqlx::query(
        "INSERT INTO photos (album_id, s3_key, url, thumb_url, caption, taken_at, sort_order, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(album_id)
    .bind(s3_key)
    .bind(url)
    .bind(input.thumb_url.clone().unwrap_or_default())
    .bind(input.caption.clone().unwrap_or_default())
    .bind(input.taken_at.clone())
    .bind(sort_order)
    .bind(&now)
    .execute(pool)
    .await?;
    get_photo(pool, result.last_insert_rowid())
        .await?
        .ok_or(Error::InvalidInput("photo vanished after insert".into()))
}

/// 按 id 取照片。
pub async fn get_photo(pool: &SqlitePool, id: i64) -> Result<Option<Photo>, Error> {
    let p = sqlx::query_as::<_, Photo>("SELECT * FROM photos WHERE id = ?")
        .bind(id)
        .fetch_optional(pool)
        .await?;
    Ok(p)
}

/// 列出某相册的照片，按 sort_order、id 排序。
pub async fn list_photos(pool: &SqlitePool, album_id: i64) -> Result<Vec<Photo>, Error> {
    let ps = sqlx::query_as::<_, Photo>(
        "SELECT * FROM photos WHERE album_id = ? ORDER BY sort_order, id",
    )
    .bind(album_id)
    .fetch_all(pool)
    .await?;
    Ok(ps)
}

/// 更新照片：改说明 / 拍摄时间 / 排序 / 移动相册。
pub async fn update_photo(
    pool: &SqlitePool,
    id: i64,
    patch: &PhotoPatch,
) -> Result<Option<Photo>, Error> {
    if get_photo(pool, id).await?.is_none() {
        return Ok(None);
    }
    if let Some(album_id) = patch.album_id {
        if get_album(pool, album_id).await?.is_none() {
            return Err(Error::InvalidInput(format!("album {album_id} not found")));
        }
    }
    if let Some(o) = patch.sort_order {
        if o < 0 {
            return Err(Error::InvalidInput("sort_order must be >= 0".into()));
        }
    }

    let mut sets: Vec<&str> = Vec::new();
    if patch.caption.is_some() {
        sets.push("caption = ?");
    }
    if patch.taken_at.is_some() {
        sets.push("taken_at = ?");
    }
    if patch.sort_order.is_some() {
        sets.push("sort_order = ?");
    }
    if patch.album_id.is_some() {
        sets.push("album_id = ?");
    }
    if !sets.is_empty() {
        let sql = format!("UPDATE photos SET {} WHERE id = ?", sets.join(", "));
        let mut q = sqlx::query(&sql);
        if let Some(c) = &patch.caption {
            q = q.bind(c);
        }
        if let Some(t) = &patch.taken_at {
            q = q.bind(t.clone());
        }
        if let Some(o) = patch.sort_order {
            q = q.bind(o);
        }
        if let Some(a) = patch.album_id {
            q = q.bind(a);
        }
        q.bind(id).execute(pool).await?;
    }
    get_photo(pool, id).await
}

/// 删除照片：若有相册拿它当封面，封面置空。
pub async fn delete_photo(pool: &SqlitePool, id: i64) -> Result<bool, Error> {
    sqlx::query("UPDATE albums SET cover_photo_id = NULL WHERE cover_photo_id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    let result = sqlx::query("DELETE FROM photos WHERE id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    Ok(result.rows_affected() > 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    async fn test_pool() -> (SqlitePool, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let url = format!("sqlite:{}/test.db", dir.path().display());
        let pool = db::connect(&url).await.unwrap();
        (pool, dir)
    }

    fn new_album(name: &str) -> NewAlbum {
        NewAlbum { name: name.into(), slug: None, description: None, sort_order: None }
    }

    fn new_photo(key: &str) -> NewPhoto {
        NewPhoto {
            s3_key: key.into(),
            url: format!("https://cdn.example/{key}"),
            thumb_url: None,
            caption: None,
            taken_at: None,
            sort_order: None,
        }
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
        assert!(update_photo(&pool, 99999, &PhotoPatch::default()).await.unwrap().is_none());
        assert!(!delete_photo(&pool, 99999).await.unwrap());
    }
}
