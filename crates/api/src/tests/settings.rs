//! 设置校验及事务原子性契约。

use super::{authed_cookie, call, json_req, test_state};
use crate::handlers::settings::save_settings;
use crate::router::build_router;
use axum::http::StatusCode;
use monoblog_core::settings;
use serde_json::json;

#[tokio::test]
async fn settings_get_put_whitelist() {
    let (state, _dir) = test_state().await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;

    let (status, v) = call(
        &app,
        json_req("GET", "/api/admin/settings", Some(&cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["settings"]["site_title"], json!("monoblog"));

    // 非白名单键 → 400
    let (status, _) = call(
        &app,
        json_req(
            "PUT",
            "/api/admin/settings",
            Some(&cookie),
            Some(json!({ "build:last": "x" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    // 非法值 → 400
    let (status, _) = call(
        &app,
        json_req(
            "PUT",
            "/api/admin/settings",
            Some(&cookie),
            Some(json!({ "comments_default": "2" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, _) = call(
        &app,
        json_req(
            "PUT",
            "/api/admin/settings",
            Some(&cookie),
            Some(json!({ "site_title": "我的博客", "posts_per_page": "20" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, v) = call(
        &app,
        json_req("GET", "/api/admin/settings", Some(&cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["settings"]["site_title"], json!("我的博客"));
    assert_eq!(v["settings"]["posts_per_page"], json!("20"));
}

#[tokio::test]
async fn settings_batch_rolls_back_if_any_write_fails() {
    let (state, _dir) = test_state().await;
    sqlx::query("CREATE TRIGGER reject_subtitle BEFORE UPDATE ON settings WHEN NEW.key = 'site_subtitle' BEGIN SELECT RAISE(ABORT, 'test failure'); END")
            .execute(&state.db).await.unwrap();
    assert!(save_settings(
        &state.db,
        &[("site_title", "changed"), ("site_subtitle", "rejected")]
    )
    .await
    .is_err());
    assert_eq!(
        settings::get_setting(&state.db, "site_title")
            .await
            .unwrap()
            .as_deref(),
        Some("monoblog")
    );
}

#[tokio::test]
async fn cdn_setting_rejects_unsafe_urls() {
    let (state, _dir) = test_state().await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;
    for value in [
        "javascript:alert(1)",
        "data:text/html,test",
        "//evil.example/path",
        "https://user:pass@cdn.example",
        "https://cdn.example/path with space",
    ] {
        let (status, _) = call(
            &app,
            json_req(
                "PUT",
                "/api/admin/settings",
                Some(&cookie),
                Some(json!({ "cdn_url": value })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{value}");
    }
    for value in ["", "https://cdn.example/assets", "/assets/"] {
        let (status, _) = call(
            &app,
            json_req(
                "PUT",
                "/api/admin/settings",
                Some(&cookie),
                Some(json!({ "cdn_url": value })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{value}");
    }
}

#[tokio::test]
async fn article_gallery_setting_defaults_off_and_invalid_batches_save_nothing() {
    let (state, _directory) = test_state().await;
    let pool = state.db.clone();
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;
    for missing in [false, true] {
        if missing {
            sqlx::query("DELETE FROM settings WHERE key = 'article_gallery_enabled'")
                .execute(&pool)
                .await
                .unwrap();
        }
        let (status, value) = call(
            &app,
            json_req("GET", "/api/admin/settings", Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(value["settings"]["article_gallery_enabled"], "0");
    }
    let (status, _) = call(
        &app,
        json_req(
            "PUT",
            "/api/admin/settings",
            Some(&cookie),
            Some(json!({ "article_gallery_enabled": "1", "site_title": "Gallery enabled" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    for invalid in ["2", "true", "false", "", " 1", "1 "] {
        let (status, _) = call(
            &app,
            json_req(
                "PUT",
                "/api/admin/settings",
                Some(&cookie),
                Some(json!({ "article_gallery_enabled": invalid, "site_title": "must not save" })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{invalid}");
        let (status, unchanged) = call(
            &app,
            json_req("GET", "/api/admin/settings", Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(unchanged["settings"]["article_gallery_enabled"], "1");
        assert_eq!(unchanged["settings"]["site_title"], "Gallery enabled");
    }
    let (status, _) = call(
        &app,
        json_req(
            "PUT",
            "/api/admin/settings",
            Some(&cookie),
            Some(json!({ "article_gallery_enabled": "0" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, disabled) = call(
        &app,
        json_req("GET", "/api/admin/settings", Some(&cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(disabled["settings"]["article_gallery_enabled"], "0");
}
