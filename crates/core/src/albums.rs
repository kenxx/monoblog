//! 相册 / 照片管理：建册、照片登记、排序、设封面、删除。
//!
//! 照片本体已直传 S3，这里只登记元数据。删除相册时其照片一并删除；
//! 删除照片时，若有相册拿它当封面则封面置空（由外键在同一条语句中完成）。

use crate::models::{Album, AlbumPatch, AlbumWithCount, NewAlbum, NewPhoto, Photo, PhotoPatch};
use crate::slug::{normalize_explicit_slug, slugify, with_suffix};
use crate::{utc_now_iso, Error};
use sqlx::{SqliteConnection, SqlitePool};

mod media;

async fn unique_slug(conn: &mut SqliteConnection, base: &str) -> Result<String, Error> {
    for n in 1..1000 {
        let candidate = if n == 1 {
            base.to_string()
        } else {
            with_suffix(base, n)
        };
        let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM albums WHERE slug = ?)")
            .bind(&candidate)
            .fetch_one(&mut *conn)
            .await?;
        if !exists {
            return Ok(candidate);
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
        Some(s) => normalize_explicit_slug(s, "album")?,
        None => slugify(name, "album"),
    };
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let slug = unique_slug(&mut tx, &base_slug).await?;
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
    .execute(&mut *tx)
    .await?;
    let id = result.last_insert_rowid();
    tx.commit().await?;
    get_album(pool, id)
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

/// 相册列表（附照片数与封面地址），按 sort_order、id 排序。
pub async fn list_albums(pool: &SqlitePool) -> Result<Vec<AlbumWithCount>, Error> {
    let rows = sqlx::query_as::<_, AlbumWithCount>(
        "SELECT a.id, a.name, a.slug, a.description, a.cover_photo_id, a.sort_order,
                a.created_at, a.updated_at, COUNT(p.id) AS photo_count,
                COALESCE(NULLIF(cover.thumb_url, ''), cover.url) AS cover_url
         FROM albums a LEFT JOIN photos p ON p.album_id = a.id
         LEFT JOIN photos cover ON cover.id = a.cover_photo_id AND cover.album_id = a.id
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
    let slug = patch
        .slug
        .as_deref()
        .map(|value| normalize_explicit_slug(value, "album"))
        .transpose()?;
    if let Some(s) = &slug {
        let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM albums WHERE slug = ? AND id != ?")
            .bind(s)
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
    // 动态 SQL 仅含代码内的固定列名和 ? 占位符；外部值全部通过 bind 传入。
    let mut q = sqlx::query(sqlx::AssertSqlSafe(sql.as_str())).bind(utc_now_iso());
    if let Some(n) = &patch.name {
        q = q.bind(n.trim());
    }
    if let Some(s) = &slug {
        q = q.bind(s);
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
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let photo = match sqlx::query_as::<_, Photo>("SELECT * FROM photos WHERE id = ?")
        .bind(photo_id)
        .fetch_optional(&mut *tx)
        .await?
    {
        Some(p) => p,
        None => return Err(Error::InvalidInput(format!("photo {photo_id} not found"))),
    };
    if photo.album_id != album_id {
        return Err(Error::InvalidInput(
            "photo does not belong to this album".into(),
        ));
    }
    let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM albums WHERE id = ?)")
        .bind(album_id)
        .fetch_one(&mut *tx)
        .await?;
    if !exists {
        return Ok(None);
    }
    let now = utc_now_iso();
    sqlx::query("UPDATE albums SET cover_photo_id = ?, updated_at = ? WHERE id = ?")
        .bind(photo_id)
        .bind(&now)
        .bind(album_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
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
    if !crate::media::valid_url(url) {
        return Err(Error::InvalidInput(
            "url must be HTTP(S) or a safe relative URL".into(),
        ));
    }
    let thumb_url = input.thumb_url.as_deref().unwrap_or_default().trim();
    if !thumb_url.is_empty() && !crate::media::valid_url(thumb_url) {
        return Err(Error::InvalidInput(
            "thumb_url must be HTTP(S) or a safe relative URL".into(),
        ));
    }
    let sort_order = input.sort_order.unwrap_or(0);
    if sort_order < 0 {
        return Err(Error::InvalidInput("sort_order must be >= 0".into()));
    }

    if let Some(value) = &input.taken_at {
        validate_taken_at(value)?;
    }
    let media = media::validate(input)?;

    let now = utc_now_iso();
    let result = sqlx::query(
        "INSERT INTO photos (album_id, s3_key, url, thumb_url, caption, taken_at, sort_order, created_at,
                            media_type, original_url, video_url, motion_original_url, duration_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(album_id)
    .bind(s3_key)
    .bind(url)
    .bind(thumb_url)
    .bind(input.caption.clone().unwrap_or_default())
    .bind(input.taken_at.clone())
    .bind(sort_order)
    .bind(&now)
    .bind(media.media_type)
    .bind(media.original_url)
    .bind(media.video_url)
    .bind(media.motion_original_url)
    .bind(media.duration_ms)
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
    if let Some(Some(value)) = &patch.taken_at {
        validate_taken_at(value)?;
    }
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let existing = sqlx::query_as::<_, Photo>("SELECT * FROM photos WHERE id = ?")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?;
    let Some(existing) = existing else {
        return Ok(None);
    };
    if let Some(album_id) = patch.album_id {
        let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM albums WHERE id = ?)")
            .bind(album_id)
            .fetch_one(&mut *tx)
            .await?;
        if !exists {
            return Err(Error::InvalidInput(format!("album {album_id} not found")));
        }
    }
    if let Some(o) = patch.sort_order {
        if o < 0 {
            return Err(Error::InvalidInput("sort_order must be >= 0".into()));
        }
    }

    if patch
        .album_id
        .is_some_and(|album_id| album_id != existing.album_id)
    {
        sqlx::query(
            "UPDATE albums SET cover_photo_id = NULL, updated_at = ? WHERE cover_photo_id = ?",
        )
        .bind(utc_now_iso())
        .bind(id)
        .execute(&mut *tx)
        .await?;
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
        // 动态 SQL 仅含代码内的固定列名和 ? 占位符；外部值全部通过 bind 传入。
        let mut q = sqlx::query(sqlx::AssertSqlSafe(sql.as_str()));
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
        q.bind(id).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    get_photo(pool, id).await
}

/// 删除照片：若有相册拿它当封面，封面置空。
pub async fn delete_photo(pool: &SqlitePool, id: i64) -> Result<bool, Error> {
    let result = sqlx::query("DELETE FROM photos WHERE id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    Ok(result.rows_affected() > 0)
}

fn validate_taken_at(value: &str) -> Result<(), Error> {
    chrono::DateTime::parse_from_rfc3339(value)
        .map(|_| ())
        .map_err(|_| Error::InvalidInput("taken_at must be an RFC3339 timestamp".into()))
}

#[cfg(test)]
mod tests;
