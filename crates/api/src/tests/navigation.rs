//! 一次提交完整导航顺序，权限/输入拒绝和数据库失败均不留下部分更新。
use super::{authed_cookie, call, json_req, test_state};
use crate::router::build_router;
use axum::http::{header, StatusCode};
use monoblog_core::{models::NewPost, posts};
use serde_json::json;

#[tokio::test]
async fn navigation_reorder_is_authenticated_same_origin_and_returns_the_complete_order() {
    let (state, _directory) = test_state().await;
    let pool = state.db.clone();
    let mut ids = Vec::new();
    for (title, is_page) in [
        ("first page", true),
        ("draft page", true),
        ("article", false),
    ] {
        let input: NewPost = serde_json::from_value(json!({
            "title": title, "is_page": is_page, "nav_order": 4
        }))
        .unwrap();
        ids.push(posts::create_post(&pool, &input).await.unwrap().id);
    }
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;
    let url = "/api/admin/pages/reorder";
    let body = json!({ "ids": [ids[1], ids[0]] });
    assert_eq!(
        call(&app, json_req("POST", url, None, Some(body.clone())))
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
    let mut request = json_req("POST", url, Some(&cookie), Some(body.clone()));
    request
        .headers_mut()
        .insert(header::HOST, "blog.example".parse().unwrap());
    request
        .headers_mut()
        .insert(header::ORIGIN, "https://other.example".parse().unwrap());
    assert_eq!(call(&app, request).await.0, StatusCode::FORBIDDEN);
    assert!(posts::list_pages(&pool, false)
        .await
        .unwrap()
        .iter()
        .all(|page| page.nav_order == 4));
    let (status, result) = call(&app, json_req("POST", url, Some(&cookie), Some(body))).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result["pages"][0]["id"], ids[1]);
    assert_eq!(result["pages"][1]["id"], ids[0]);
    assert_eq!(result["pages"][0]["nav_order"], 0);
    assert_eq!(result["pages"][1]["nav_order"], 1);
    assert_eq!(
        posts::get_post(&pool, ids[2])
            .await
            .unwrap()
            .unwrap()
            .nav_order,
        4
    );

    for invalid in [
        json!({ "ids": [ids[0]] }),
        json!({ "ids": [ids[0], ids[0]] }),
        json!({ "ids": [ids[0], ids[2]] }),
        json!({ "ids": [ids[0], 999_999] }),
        json!({ "ids": [ids[0], 0] }),
    ] {
        assert_eq!(
            call(&app, json_req("POST", url, Some(&cookie), Some(invalid)))
                .await
                .0,
            StatusCode::BAD_REQUEST
        );
    }
    for invalid in [
        json!({ "ids": [1.5] }),
        json!({ "ids": ["1"] }),
        json!({ "ids": null }),
        json!({ "ids": [ids[1], ids[0]], "extra": true }),
    ] {
        assert_eq!(
            call(&app, json_req("POST", url, Some(&cookie), Some(invalid)))
                .await
                .0,
            StatusCode::UNPROCESSABLE_ENTITY
        );
    }
    let pages = posts::list_pages(&pool, false).await.unwrap();
    assert_eq!(
        pages.iter().map(|page| page.id).collect::<Vec<_>>(),
        [ids[1], ids[0]]
    );
}

#[tokio::test]
async fn navigation_reorder_sql_failure_rolls_back_and_can_be_retried_once() {
    let (state, _directory) = test_state().await;
    let pool = state.db.clone();
    let mut ids = Vec::new();
    for title in ["one", "two", "three"] {
        let input: NewPost =
            serde_json::from_value(json!({ "title": title, "is_page": true })).unwrap();
        ids.push(posts::create_post(&pool, &input).await.unwrap().id);
    }
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "CREATE TRIGGER reject_navigation BEFORE UPDATE OF nav_order ON posts \
         WHEN NEW.id = {} BEGIN SELECT RAISE(ABORT, 'test failure'); END",
        ids[2]
    )))
    .execute(&pool)
    .await
    .unwrap();
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;
    let body = json!({ "ids": [ids[1], ids[0], ids[2]] });
    let (status, _) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/pages/reorder",
            Some(&cookie),
            Some(body.clone()),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    let pages = posts::list_pages(&pool, false).await.unwrap();
    assert_eq!(pages.iter().map(|page| page.id).collect::<Vec<_>>(), ids);
    assert!(pages.iter().all(|page| page.nav_order == 0));
    sqlx::query("DROP TRIGGER reject_navigation")
        .execute(&pool)
        .await
        .unwrap();
    let (status, result) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/pages/reorder",
            Some(&cookie),
            Some(body),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result["pages"][0]["id"], ids[1]);
    assert_eq!(result["pages"][1]["id"], ids[0]);
    assert_eq!(result["pages"][2]["id"], ids[2]);
}
