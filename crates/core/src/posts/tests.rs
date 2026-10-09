use super::*;
use crate::db;
use crate::models::{NewTag, PostPatch};
use crate::slug::valid_slug;

async fn test_pool() -> (SqlitePool, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let url = format!("sqlite:{}/test.db", dir.path().display());
    let pool = db::connect(&url).await.unwrap();
    (pool, dir)
}

async fn make_tag(pool: &SqlitePool, name: &str) -> i64 {
    let t = crate::tags::create_tag(
        pool,
        &NewTag {
            name: name.into(),
            slug: None,
        },
    )
    .await
    .unwrap();
    t.id
}

fn new_post(title: &str) -> NewPost {
    NewPost {
        title: title.into(),
        slug: None,
        content_md: Some("hello".into()),
        summary: None,
        cover_url: None,
        category_id: None,
        status: None,
        tags: None,
        comments_enabled: None,
        is_page: None,
        nav_order: None,
    }
}

#[tokio::test]
async fn published_slug_and_first_publication_survive_withdrawal() {
    let (pool, _dir) = test_pool().await;
    let post = create_post(&pool, &new_post("original")).await.unwrap();
    publish_post(&pool, post.id).await.unwrap();
    sqlx::query("UPDATE posts SET published_at = '2020-01-01T00:00:00Z' WHERE id = ?")
        .bind(post.id)
        .execute(&pool)
        .await
        .unwrap();
    unpublish_post(&pool, post.id).await.unwrap();
    assert!(matches!(
        update_post(
            &pool,
            post.id,
            &PostPatch {
                slug: Some("changed".into()),
                ..Default::default()
            }
        )
        .await,
        Err(Error::InvalidInput(_))
    ));
    let republished = publish_post(&pool, post.id).await.unwrap().unwrap();
    assert_eq!(
        republished.published_at.as_deref(),
        Some("2020-01-01T00:00:00Z")
    );
}

#[tokio::test]
async fn failed_tag_write_rolls_back_post_cover_and_existing_tags() {
    let (pool, _dir) = test_pool().await;
    let good = make_tag(&pool, "good").await;
    let bad = make_tag(&pool, "bad").await;
    let mut input = new_post("before");
    input.tags = Some(vec![good]);
    input.cover_url = Some("/uploads/media/original.png".into());
    let post = create_post(&pool, &input).await.unwrap();
    sqlx::query(sqlx::AssertSqlSafe(format!("CREATE TRIGGER reject_tag BEFORE INSERT ON post_tags WHEN NEW.tag_id = {bad} BEGIN SELECT RAISE(ABORT, 'test failure'); END")))
        .execute(&pool).await.unwrap();

    let patch = PostPatch {
        title: Some("after".into()),
        cover_url: Some(Some("/uploads/media/replacement.png".into())),
        tags: Some(vec![bad]),
        ..Default::default()
    };
    assert!(update_post(&pool, post.id, &patch).await.is_err());
    assert_eq!(
        get_post(&pool, post.id).await.unwrap().unwrap().title,
        "before"
    );
    assert_eq!(
        get_post(&pool, post.id)
            .await
            .unwrap()
            .unwrap()
            .cover_url
            .as_deref(),
        Some("/uploads/media/original.png")
    );
    assert_eq!(tags_for_post(&pool, post.id).await.unwrap()[0].id, good);
    assert!(set_post_tags(&pool, post.id, &[bad]).await.is_err());
    assert_eq!(tags_for_post(&pool, post.id).await.unwrap()[0].id, good);

    input.title = "new".into();
    input.tags = Some(vec![bad]);
    assert!(create_post(&pool, &input).await.is_err());
    assert_eq!(list_posts(&pool, None, None, 100, 0).await.unwrap().1, 1);
}

#[tokio::test]
async fn concurrent_creates_get_valid_unique_slugs() {
    let (pool, _dir) = test_pool().await;
    let tag = make_tag(&pool, "shared").await;
    let mut tasks = Vec::new();
    for _ in 0..12 {
        let pool = pool.clone();
        tasks.push(tokio::spawn(async move {
            let mut input = new_post(&"a".repeat(250));
            input.tags = Some(vec![tag]);
            create_post(&pool, &input).await.unwrap()
        }));
    }
    let mut slugs = std::collections::HashSet::new();
    for task in tasks {
        let post = task.await.unwrap();
        assert!(valid_slug(&post.slug));
        assert!(slugs.insert(post.slug));
    }
    assert!(set_post_tags(&pool, 999999, &[]).await.is_err());
}

#[tokio::test]
async fn clear_category_with_patch() {
    let (pool, _dir) = test_pool().await;
    let category = crate::categories::create_category(
        &pool,
        &crate::models::NewCategory {
            name: "test".into(),
            slug: None,
            description: None,
            sort_order: None,
        },
    )
    .await
    .unwrap();
    let mut input = new_post("categorized");
    input.category_id = Some(category.id);
    let post = create_post(&pool, &input).await.unwrap();
    let result = update_post(
        &pool,
        post.id,
        &PostPatch {
            category_id: Some(None),
            ..Default::default()
        },
    )
    .await
    .unwrap()
    .unwrap();
    assert_eq!(result.category_id, None);
}

#[tokio::test]
async fn create_with_tags_and_flags() {
    let (pool, _dir) = test_pool().await;
    let t1 = make_tag(&pool, "rust").await;
    let t2 = make_tag(&pool, "life").await;
    let mut input = new_post("带标签的文章");
    input.tags = Some(vec![t1, t2]);
    input.comments_enabled = Some(true);
    input.is_page = Some(false);
    input.nav_order = Some(3);
    let post = create_post(&pool, &input).await.unwrap();
    assert!(post.comments_enabled);
    assert_eq!(post.nav_order, 3);
    assert!(!post.is_page);

    let detail = get_post_detail(&pool, post.id).await.unwrap().unwrap();
    let names: Vec<_> = detail.tags.iter().map(|t| t.name.as_str()).collect();
    assert_eq!(names, vec!["rust", "life"]);

    // 替换式更新标签
    let patch = PostPatch {
        tags: Some(vec![t2]),
        ..Default::default()
    };
    update_post(&pool, post.id, &patch).await.unwrap();
    let detail = get_post_detail(&pool, post.id).await.unwrap().unwrap();
    assert_eq!(detail.tags.len(), 1);
    assert_eq!(detail.tags[0].name, "life");

    // 不存在的标签 id 报错
    let patch = PostPatch {
        tags: Some(vec![99999]),
        ..Default::default()
    };
    assert!(matches!(
        update_post(&pool, post.id, &patch).await,
        Err(Error::InvalidInput(_))
    ));
}

#[tokio::test]
async fn list_pages_and_comments_effective() {
    let (pool, _dir) = test_pool().await;
    let mut p = new_post("关于页");
    p.is_page = Some(true);
    p.nav_order = Some(2);
    p.status = Some("published".into());
    let page = create_post(&pool, &p).await.unwrap();
    assert!(page.is_page);

    let mut d = new_post("草稿页");
    d.is_page = Some(true);
    d.status = Some("draft".into());
    create_post(&pool, &d).await.unwrap();

    let all = list_pages(&pool, false).await.unwrap();
    assert_eq!(all.len(), 2);
    let published = list_pages(&pool, true).await.unwrap();
    assert_eq!(published.len(), 1);
    assert_eq!(published[0].id, page.id);

    // effective 规则：两级都开才算开
    let mut art = new_post("评论测试");
    art.comments_enabled = Some(true);
    art.status = Some("published".into());
    let art = create_post(&pool, &art).await.unwrap();
    // 默认 comments_default=0 → 不生效
    assert!(!comments_effective(&pool, &art).await.unwrap());
    settings::set_setting(&pool, "comments_default", "1")
        .await
        .unwrap();
    assert!(comments_effective(&pool, &art).await.unwrap());
    // 文章级关闭 → 不生效
    let patch = PostPatch {
        comments_enabled: Some(false),
        ..Default::default()
    };
    let art = update_post(&pool, art.id, &patch).await.unwrap().unwrap();
    assert!(!comments_effective(&pool, &art).await.unwrap());
}
