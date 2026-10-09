//! 分类 CRUD：新建 / 查询 / 列表 / 改名 / 排序 / 删除。
//!
//! 删除分类时，把归属文章的 category_id 置空（由外键在同一条语句中完成）。

use crate::models::{Category, CategoryPatch, NewCategory};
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
        let exists: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM categories WHERE slug = ?)")
                .bind(&candidate)
                .fetch_one(&mut *conn)
                .await?;
        if !exists {
            return Ok(candidate);
        }
    }
    Err(Error::InvalidInput("cannot find a unique slug".into()))
}

/// 新建分类。
pub async fn create_category(pool: &SqlitePool, input: &NewCategory) -> Result<Category, Error> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err(Error::InvalidInput("name must not be empty".into()));
    }
    let base_slug = match &input.slug {
        Some(s) => normalize_explicit_slug(s, "category")?,
        None => slugify(name, "category"),
    };
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let slug = unique_slug(&mut tx, &base_slug).await?;
    let sort_order = input.sort_order.unwrap_or(0);
    if sort_order < 0 {
        return Err(Error::InvalidInput("sort_order must be >= 0".into()));
    }

    let result = sqlx::query(
        "INSERT INTO categories (name, slug, description, sort_order) VALUES (?, ?, ?, ?)",
    )
    .bind(name)
    .bind(&slug)
    .bind(input.description.clone().unwrap_or_default())
    .bind(sort_order)
    .execute(&mut *tx)
    .await?;
    let id = result.last_insert_rowid();
    tx.commit().await?;
    get_category(pool, id)
        .await?
        .ok_or(Error::InvalidInput("category vanished after insert".into()))
}

/// 按 id 取分类。
pub async fn get_category(pool: &SqlitePool, id: i64) -> Result<Option<Category>, Error> {
    let c = sqlx::query_as::<_, Category>("SELECT * FROM categories WHERE id = ?")
        .bind(id)
        .fetch_optional(pool)
        .await?;
    Ok(c)
}

/// 分类列表，按 sort_order、id 排序。
pub async fn list_categories(pool: &SqlitePool) -> Result<Vec<Category>, Error> {
    let cs = sqlx::query_as::<_, Category>("SELECT * FROM categories ORDER BY sort_order, id")
        .fetch_all(pool)
        .await?;
    Ok(cs)
}

/// 更新分类（改名 / 改 slug / 改描述 / 改排序）。
pub async fn update_category(
    pool: &SqlitePool,
    id: i64,
    patch: &CategoryPatch,
) -> Result<Option<Category>, Error> {
    if get_category(pool, id).await?.is_none() {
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
        .map(|value| normalize_explicit_slug(value, "category"))
        .transpose()?;
    if let Some(s) = &slug {
        let n: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM categories WHERE slug = ? AND id != ?")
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

    let mut sets: Vec<&str> = Vec::new();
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
    if !sets.is_empty() {
        let sql = format!("UPDATE categories SET {} WHERE id = ?", sets.join(", "));
        // 动态 SQL 仅含代码内的固定列名和 ? 占位符；外部值全部通过 bind 传入。
        let mut q = sqlx::query(sqlx::AssertSqlSafe(sql.as_str()));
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
    }
    get_category(pool, id).await
}

/// 删除分类：归属文章的 category_id 置空（硬删除）。
pub async fn delete_category(pool: &SqlitePool, id: i64) -> Result<bool, Error> {
    let result = sqlx::query("DELETE FROM categories WHERE id = ?")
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

    fn new_cat(name: &str) -> NewCategory {
        NewCategory {
            name: name.into(),
            slug: None,
            description: None,
            sort_order: None,
        }
    }

    #[tokio::test]
    async fn crud_and_sort_order() {
        let (pool, _dir) = test_pool().await;
        let mut a = new_cat("技术");
        a.sort_order = Some(2);
        let ca = create_category(&pool, &a).await.unwrap();
        assert_eq!(ca.slug, "ji-shu");
        let mut b = new_cat("生活");
        b.sort_order = Some(1);
        let cb = create_category(&pool, &b).await.unwrap();

        let list = list_categories(&pool).await.unwrap();
        assert_eq!(list[0].id, cb.id, "sort_order 小的排前面");
        assert_eq!(list[1].id, ca.id);

        // 改名 + 改排序
        let patch = CategoryPatch {
            name: Some("Tech".into()),
            sort_order: Some(0),
            ..Default::default()
        };
        let updated = update_category(&pool, ca.id, &patch)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(updated.name, "Tech");
        assert_eq!(updated.sort_order, 0);

        // slug 冲突
        let patch = CategoryPatch {
            slug: Some(cb.slug.clone()),
            ..Default::default()
        };
        assert!(matches!(
            update_category(&pool, ca.id, &patch).await,
            Err(Error::InvalidInput(_))
        ));

        // 删除：文章的 category_id 置空
        let post = crate::posts::create_post(
            &pool,
            &crate::models::NewPost {
                title: "t".into(),
                slug: None,
                content_md: None,
                summary: None,
                cover_url: None,
                category_id: Some(ca.id),
                status: None,
                tags: None,
                comments_enabled: None,
                is_page: None,
                nav_order: None,
            },
        )
        .await
        .unwrap();
        assert!(delete_category(&pool, ca.id).await.unwrap());
        let post = crate::posts::get_post(&pool, post.id)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(post.category_id, None);
        assert!(!delete_category(&pool, 99999).await.unwrap());
    }
}
