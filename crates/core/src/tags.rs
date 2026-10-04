//! 标签 CRUD + 合并。
//!
//! 标签名归一化：入库前 trim；slug 统一小写。合并（from → to）把
//! from 的全部文章关联搬到 to（去重），再删除 from 标签。

use crate::models::{NewTag, Tag, TagPatch};
use crate::slug::{slugify, valid_slug};
use crate::Error;
use sqlx::SqlitePool;

async fn slug_exists(pool: &SqlitePool, slug: &str) -> Result<bool, Error> {
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tags WHERE slug = ?")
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

/// 新建标签。
pub async fn create_tag(pool: &SqlitePool, input: &NewTag) -> Result<Tag, Error> {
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
        None => slugify(name, "tag"),
    };
    let slug = unique_slug(pool, &base_slug).await?;

    let result = sqlx::query("INSERT INTO tags (name, slug) VALUES (?, ?)")
        .bind(name)
        .bind(&slug)
        .execute(pool)
        .await?;
    get_tag(pool, result.last_insert_rowid())
        .await?
        .ok_or(Error::InvalidInput("tag vanished after insert".into()))
}

/// 按 id 取标签。
pub async fn get_tag(pool: &SqlitePool, id: i64) -> Result<Option<Tag>, Error> {
    let t = sqlx::query_as::<_, Tag>("SELECT * FROM tags WHERE id = ?")
        .bind(id)
        .fetch_optional(pool)
        .await?;
    Ok(t)
}

/// 标签列表，按 id 排序。
pub async fn list_tags(pool: &SqlitePool) -> Result<Vec<Tag>, Error> {
    let ts = sqlx::query_as::<_, Tag>("SELECT * FROM tags ORDER BY id")
        .fetch_all(pool)
        .await?;
    Ok(ts)
}

/// 更新标签（改名 / 改 slug）。
pub async fn update_tag(pool: &SqlitePool, id: i64, patch: &TagPatch) -> Result<Option<Tag>, Error> {
    if get_tag(pool, id).await?.is_none() {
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
        let n: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM tags WHERE slug = ? AND id != ?")
                .bind(&s)
                .bind(id)
                .fetch_one(pool)
                .await?;
        if n > 0 {
            return Err(Error::InvalidInput("slug already exists".into()));
        }
    }

    let mut sets: Vec<&str> = Vec::new();
    if patch.name.is_some() {
        sets.push("name = ?");
    }
    if patch.slug.is_some() {
        sets.push("slug = ?");
    }
    if !sets.is_empty() {
        let sql = format!("UPDATE tags SET {} WHERE id = ?", sets.join(", "));
        let mut q = sqlx::query(&sql);
        if let Some(n) = &patch.name {
            q = q.bind(n.trim());
        }
        if let Some(s) = &patch.slug {
            q = q.bind(s.trim().to_lowercase());
        }
        q.bind(id).execute(pool).await?;
    }
    get_tag(pool, id).await
}

/// 删除标签：先清关联（硬删除）。
pub async fn delete_tag(pool: &SqlitePool, id: i64) -> Result<bool, Error> {
    sqlx::query("DELETE FROM post_tags WHERE tag_id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    let result = sqlx::query("DELETE FROM tags WHERE id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    Ok(result.rows_affected() > 0)
}

/// 合并标签：把 from_id 的全部文章关联搬到 to_id（已有关联去重），再删除 from 标签。
pub async fn merge_tags(pool: &SqlitePool, from_id: i64, to_id: i64) -> Result<(), Error> {
    if from_id == to_id {
        return Err(Error::InvalidInput("cannot merge a tag into itself".into()));
    }
    if get_tag(pool, from_id).await?.is_none() {
        return Err(Error::InvalidInput(format!("tag {from_id} not found")));
    }
    if get_tag(pool, to_id).await?.is_none() {
        return Err(Error::InvalidInput(format!("tag {to_id} not found")));
    }

    let mut tx = pool.begin().await?;
    // 目标已有关联的行会被 IGNORE 跳过（主键冲突），随后残留的 from 行整体删除。
    sqlx::query("UPDATE OR IGNORE post_tags SET tag_id = ? WHERE tag_id = ?")
        .bind(to_id)
        .bind(from_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM post_tags WHERE tag_id = ?")
        .bind(from_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM tags WHERE id = ?")
        .bind(from_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::models::NewPost;

    async fn test_pool() -> (SqlitePool, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let url = format!("sqlite:{}/test.db", dir.path().display());
        let pool = db::connect(&url).await.unwrap();
        (pool, dir)
    }

    fn new_tag(name: &str) -> NewTag {
        NewTag { name: name.into(), slug: None }
    }

    fn new_post(title: &str, tags: Vec<i64>) -> NewPost {
        NewPost {
            title: title.into(),
            slug: None,
            content_md: None,
            summary: None,
            category_id: None,
            status: None,
            tags: Some(tags),
            comments_enabled: None,
            is_page: None,
            nav_order: None,
        }
    }

    #[tokio::test]
    async fn crud_and_merge() {
        let (pool, _dir) = test_pool().await;
        let t1 = create_tag(&pool, &new_tag("Rust")).await.unwrap();
        assert_eq!(t1.slug, "rust");
        let t2 = create_tag(&pool, &new_tag("rust-lang")).await.unwrap();

        // 改名
        let patch = TagPatch { name: Some("Rust Lang".into()), ..Default::default() };
        let updated = update_tag(&pool, t2.id, &patch).await.unwrap().unwrap();
        assert_eq!(updated.name, "Rust Lang");

        // 两篇文章：一篇同时打两个标签，一篇只打 from
        let p1 = crate::posts::create_post(&pool, &new_post("p1", vec![t1.id, t2.id])).await.unwrap();
        let p2 = crate::posts::create_post(&pool, &new_post("p2", vec![t1.id])).await.unwrap();

        merge_tags(&pool, t1.id, t2.id).await.unwrap();

        assert!(get_tag(&pool, t1.id).await.unwrap().is_none(), "from 标签已删除");
        let d1 = crate::posts::get_post_detail(&pool, p1.id).await.unwrap().unwrap();
        assert_eq!(d1.tags.len(), 1, "重复关联去重");
        assert_eq!(d1.tags[0].id, t2.id);
        let d2 = crate::posts::get_post_detail(&pool, p2.id).await.unwrap().unwrap();
        assert_eq!(d2.tags.len(), 1);
        assert_eq!(d2.tags[0].id, t2.id);

        // 自合并 / 不存在的标签报错
        assert!(matches!(
            merge_tags(&pool, t2.id, t2.id).await,
            Err(Error::InvalidInput(_))
        ));
        assert!(matches!(
            merge_tags(&pool, 99999, t2.id).await,
            Err(Error::InvalidInput(_))
        ));

        // 删除标签清关联
        assert!(delete_tag(&pool, t2.id).await.unwrap());
        let d1 = crate::posts::get_post_detail(&pool, p1.id).await.unwrap().unwrap();
        assert!(d1.tags.is_empty());
    }
}
