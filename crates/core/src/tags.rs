//! 标签 CRUD + 合并。
//!
//! 标签名归一化：入库前 trim；slug 统一小写。合并（from → to）把
//! from 的全部文章关联搬到 to（去重），再删除 from 标签。

use crate::models::{NewTag, Tag, TagPatch};
use crate::slug::{normalize_explicit_slug, slugify, with_suffix};
use crate::Error;
use sqlx::{SqliteConnection, SqlitePool};

async fn unique_slug(conn: &mut SqliteConnection, base: &str) -> Result<String, Error> {
    for n in 1..1000 {
        let candidate = if n == 1 {
            base.to_string()
        } else {
            with_suffix(base, n)
        };
        let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM tags WHERE slug = ?)")
            .bind(&candidate)
            .fetch_one(&mut *conn)
            .await?;
        if !exists {
            return Ok(candidate);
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
        Some(s) => normalize_explicit_slug(s, "tag")?,
        None => slugify(name, "tag"),
    };
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let slug = unique_slug(&mut tx, &base_slug).await?;

    let result = sqlx::query("INSERT INTO tags (name, slug) VALUES (?, ?)")
        .bind(name)
        .bind(&slug)
        .execute(&mut *tx)
        .await?;
    let id = result.last_insert_rowid();
    tx.commit().await?;
    get_tag(pool, id)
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
pub async fn update_tag(
    pool: &SqlitePool,
    id: i64,
    patch: &TagPatch,
) -> Result<Option<Tag>, Error> {
    if get_tag(pool, id).await?.is_none() {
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
        .map(|value| normalize_explicit_slug(value, "tag"))
        .transpose()?;
    if let Some(s) = &slug {
        let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tags WHERE slug = ? AND id != ?")
            .bind(s)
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
        // 动态 SQL 仅含代码内的固定列名和 ? 占位符；外部值全部通过 bind 传入。
        let mut q = sqlx::query(sqlx::AssertSqlSafe(sql.as_str()));
        if let Some(n) = &patch.name {
            q = q.bind(n.trim());
        }
        if let Some(s) = &slug {
            q = q.bind(s);
        }
        q.bind(id).execute(pool).await?;
    }
    get_tag(pool, id).await
}

/// 删除标签：外键在同一条语句中级联清理关联（硬删除）。
pub async fn delete_tag(pool: &SqlitePool, id: i64) -> Result<bool, Error> {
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
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    for id in [from_id, to_id] {
        let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM tags WHERE id = ?)")
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;
        if !exists {
            return Err(Error::InvalidInput(format!("tag {id} not found")));
        }
    }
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
        NewTag {
            name: name.into(),
            slug: None,
        }
    }

    fn new_post(title: &str, tags: Vec<i64>) -> NewPost {
        NewPost {
            title: title.into(),
            slug: None,
            content_md: None,
            summary: None,
            cover_url: None,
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
        let patch = TagPatch {
            name: Some("Rust Lang".into()),
            ..Default::default()
        };
        let updated = update_tag(&pool, t2.id, &patch).await.unwrap().unwrap();
        assert_eq!(updated.name, "Rust Lang");

        // 两篇文章：一篇同时打两个标签，一篇只打 from
        let p1 = crate::posts::create_post(&pool, &new_post("p1", vec![t1.id, t2.id]))
            .await
            .unwrap();
        let p2 = crate::posts::create_post(&pool, &new_post("p2", vec![t1.id]))
            .await
            .unwrap();

        merge_tags(&pool, t1.id, t2.id).await.unwrap();

        assert!(
            get_tag(&pool, t1.id).await.unwrap().is_none(),
            "from 标签已删除"
        );
        let d1 = crate::posts::get_post_detail(&pool, p1.id)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(d1.tags.len(), 1, "重复关联去重");
        assert_eq!(d1.tags[0].id, t2.id);
        let d2 = crate::posts::get_post_detail(&pool, p2.id)
            .await
            .unwrap()
            .unwrap();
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
        let d1 = crate::posts::get_post_detail(&pool, p1.id)
            .await
            .unwrap()
            .unwrap();
        assert!(d1.tags.is_empty());
    }
}
