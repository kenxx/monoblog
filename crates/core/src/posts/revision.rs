use super::detail_on;
use crate::{
    models::{PostDetail, PostStatus},
    utc_now_iso, Error,
};
use sqlx::{SqliteConnection, SqlitePool};

async fn current(conn: &mut SqliteConnection, id: i64, expected: i64) -> Result<bool, Error> {
    match sqlx::query_scalar::<_, i64>("SELECT revision FROM posts WHERE id = ?")
        .bind(id)
        .fetch_optional(conn)
        .await?
    {
        None => Ok(false),
        Some(revision) if revision == expected => Ok(true),
        Some(_) => Err(Error::PostRevisionConflict),
    }
}

pub async fn delete_post_if_current(
    pool: &SqlitePool,
    id: i64,
    revision: i64,
) -> Result<bool, Error> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    if !current(&mut tx, id, revision).await? {
        return Ok(false);
    }
    sqlx::query("DELETE FROM posts WHERE id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(true)
}

pub async fn set_status_if_current(
    pool: &SqlitePool,
    id: i64,
    revision: i64,
    status: PostStatus,
) -> Result<Option<PostDetail>, Error> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    if !current(&mut tx, id, revision).await? {
        return Ok(None);
    }
    let now = utc_now_iso();
    sqlx::query(
        "UPDATE posts SET status = ?1, updated_at = ?2,
         published_at = CASE WHEN ?1 = 'published' THEN COALESCE(published_at, ?2) ELSE published_at END
         WHERE id = ?3 AND status != ?1",
    ).bind(status.as_str()).bind(now).bind(id).execute(&mut *tx).await?;
    let detail = detail_on(&mut tx, id).await?;
    tx.commit().await?;
    Ok(detail)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        db,
        models::{NewPost, NewTag, PostPatch, TagPatch},
        posts::{create_post_detail, get_post_detail, set_post_tags, update_post_if_current},
        tags,
    };

    #[tokio::test]
    async fn tag_relations_and_metadata_invalidate_loaded_post_versions() {
        let dir = tempfile::tempdir().unwrap();
        let pool = db::connect(&format!("sqlite:{}/test.db", dir.path().display()))
            .await
            .unwrap();
        let post = create_post_detail(
            &pool,
            &NewPost {
                title: "revision".into(),
                slug: None,
                content_md: None,
                summary: None,
                cover_url: None,
                category_id: None,
                status: None,
                tags: None,
                comments_enabled: None,
                is_page: None,
                nav_order: None,
            },
        )
        .await
        .unwrap()
        .post;
        let tag = tags::create_tag(
            &pool,
            &NewTag {
                name: "tag".into(),
                slug: None,
            },
        )
        .await
        .unwrap();
        set_post_tags(&pool, post.id, &[tag.id]).await.unwrap();
        assert!(matches!(
            update_post_if_current(&pool, post.id, post.revision, &PostPatch::default()).await,
            Err(Error::PostRevisionConflict)
        ));
        let with_tag = get_post_detail(&pool, post.id).await.unwrap().unwrap();
        assert_eq!(with_tag.tags[0].id, tag.id);
        tags::update_tag(
            &pool,
            tag.id,
            &TagPatch {
                name: Some("renamed".into()),
                slug: None,
            },
        )
        .await
        .unwrap();
        let renamed = get_post_detail(&pool, post.id).await.unwrap().unwrap();
        assert_eq!(renamed.tags[0].name, "renamed");
        assert!(renamed.post.revision > with_tag.post.revision);
        tags::delete_tag(&pool, tag.id).await.unwrap();
        let untagged = get_post_detail(&pool, post.id).await.unwrap().unwrap();
        assert!(untagged.tags.is_empty());
        assert!(untagged.post.revision > renamed.post.revision);
    }
}
