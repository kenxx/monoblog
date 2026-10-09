use super::*;
use crate::db;
use serde_json::json;

async fn fixtures() -> (SqlitePool, tempfile::TempDir, Vec<Post>) {
    let directory = tempfile::tempdir().unwrap();
    let pool = db::connect(&format!("sqlite:{}/test.db", directory.path().display()))
        .await
        .unwrap();
    let mut posts = Vec::new();
    for (title, is_page, status) in [
        ("published page", true, "published"),
        ("draft page", true, "draft"),
        ("last page", true, "draft"),
        ("ordinary article", false, "published"),
    ] {
        let input: NewPost = serde_json::from_value(json!({
            "title": title, "is_page": is_page, "status": status, "nav_order": 5,
            "content_md": "body", "cover_url": "/cover.png"
        }))
        .unwrap();
        posts.push(create_post(&pool, &input).await.unwrap());
    }
    (pool, directory, posts)
}

#[tokio::test]
async fn navigation_reorders_all_pages_including_drafts_without_changing_article_content() {
    let (pool, _directory, before) = fixtures().await;
    let ids = [before[2].id, before[0].id, before[1].id];
    let reordered = reorder_pages(&pool, &ids).await.unwrap();
    assert_eq!(
        reordered.iter().map(|post| post.id).collect::<Vec<_>>(),
        ids
    );
    assert_eq!(
        reordered
            .iter()
            .map(|post| post.nav_order)
            .collect::<Vec<_>>(),
        [0, 1, 2]
    );
    for post in &reordered {
        let previous = before.iter().find(|item| item.id == post.id).unwrap();
        assert_eq!(post.title, previous.title);
        assert_eq!(post.content_md, previous.content_md);
        assert_eq!(post.cover_url, previous.cover_url);
        assert_eq!(post.status, previous.status);
        assert_eq!(post.published_at, previous.published_at);
    }
    let article = get_post(&pool, before[3].id).await.unwrap().unwrap();
    assert_eq!(article.nav_order, 5);
    assert_eq!(article.updated_at, before[3].updated_at);
}

#[tokio::test]
async fn navigation_rejects_duplicates_missing_unknown_non_page_and_non_positive_ids() {
    let (pool, _directory, before) = fixtures().await;
    let (a, b, c, article) = (before[0].id, before[1].id, before[2].id, before[3].id);
    for ids in [
        vec![a, a, c],
        vec![a, b],
        vec![a, b, 999_999],
        vec![a, b, article],
        vec![0, b, c],
        vec![-1, b, c],
        vec![a, b, c, article],
        vec![],
    ] {
        assert!(matches!(
            reorder_pages(&pool, &ids).await,
            Err(Error::InvalidInput(_))
        ));
        let unchanged = list_pages(&pool, false).await.unwrap();
        assert!(unchanged.iter().all(|post| post.nav_order == 5));
        assert_eq!(
            unchanged
                .iter()
                .map(|post| &post.updated_at)
                .collect::<Vec<_>>(),
            before[..3]
                .iter()
                .map(|post| &post.updated_at)
                .collect::<Vec<_>>()
        );
    }
    // The complete set becomes stale if an article changes into a navigation page.
    update_post(
        &pool,
        article,
        &crate::models::PostPatch {
            is_page: Some(true),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert!(reorder_pages(&pool, &[a, b, c]).await.is_err());
}

#[tokio::test]
async fn navigation_rolls_back_prior_updates_when_a_later_sql_write_fails() {
    let (pool, _directory, before) = fixtures().await;
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "CREATE TRIGGER reject_navigation BEFORE UPDATE OF nav_order ON posts \
         WHEN NEW.id = {} BEGIN SELECT RAISE(ABORT, 'test failure'); END",
        before[0].id
    )))
    .execute(&pool)
    .await
    .unwrap();
    // The first write succeeds, then the second one is rejected by the trigger.
    assert!(
        reorder_pages(&pool, &[before[2].id, before[0].id, before[1].id])
            .await
            .is_err()
    );
    let unchanged = list_pages(&pool, false).await.unwrap();
    for (post, previous) in unchanged.iter().zip(&before) {
        assert_eq!(post.id, previous.id);
        assert_eq!(post.nav_order, previous.nav_order);
        assert_eq!(post.updated_at, previous.updated_at);
    }
}
