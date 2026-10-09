//! 后台存储配置、凭证隐藏、即时签名及数据库/环境优先级契约。

use super::{
    authed_cookie, call,
    environment::{S3Environment, S3_ENV_LOCK},
    json_req, test_state,
};
use crate::router::build_router;
use axum::{
    http::{header, StatusCode},
    Router,
};
use serde_json::{json, Value};

const ACCESS_KEY: &str = "api-test-access-key";
const SECRET_KEY: &str = "api-test-secret-value";

fn configured() -> Value {
    json!({
        "enabled": true,
        "bucket": "api-bucket",
        "region": "us-east-1",
        "endpoint": "https://objects.example",
        "public_base": "https://cdn.example",
        "sync_site": false,
        "access_key": ACCESS_KEY,
        "secret_key": SECRET_KEY,
    })
}

fn without_credentials(mut input: Value) -> Value {
    let fields = input.as_object_mut().unwrap();
    fields.remove("access_key");
    fields.remove("secret_key");
    input
}

fn assert_private_credentials(view: &Value) {
    assert!(view.get("access_key").is_none());
    assert!(view.get("secret_key").is_none());
    let body = view.to_string();
    assert!(!body.contains(ACCESS_KEY));
    assert!(!body.contains(SECRET_KEY));
}

async fn save(app: &Router, cookie: &str, input: Value) -> (StatusCode, Value) {
    call(
        app,
        json_req("PUT", "/api/admin/storage", Some(cookie), Some(input)),
    )
    .await
}

async fn view(app: &Router, cookie: &str) -> Value {
    let (status, value) = call(
        app,
        json_req("GET", "/api/admin/storage", Some(cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_private_credentials(&value);
    value
}

async fn sign(app: &Router, cookie: &str) -> (StatusCode, Value) {
    call(
        app,
        json_req(
            "POST",
            "/api/admin/media/sign",
            Some(cookie),
            Some(json!({
                "filename": "image.png", "content_type": "image/png", "kind": "image",
            })),
        ),
    )
    .await
}

#[tokio::test]
async fn storage_configuration_requires_authentication_and_same_origin() {
    let (state, _directory) = test_state().await;
    let app = build_router(state);
    assert_eq!(
        call(&app, json_req("GET", "/api/admin/storage", None, None))
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        call(
            &app,
            json_req("PUT", "/api/admin/storage", None, Some(configured()))
        )
        .await
        .0,
        StatusCode::UNAUTHORIZED
    );
    let cookie = authed_cookie(&app).await;
    let mut request = json_req(
        "PUT",
        "/api/admin/storage",
        Some(&cookie),
        Some(configured()),
    );
    request
        .headers_mut()
        .insert(header::HOST, "localhost:3000".parse().unwrap());
    request
        .headers_mut()
        .insert(header::ORIGIN, "https://evil.example".parse().unwrap());
    assert_eq!(call(&app, request).await.0, StatusCode::FORBIDDEN);
    assert_eq!(save(&app, &cookie, configured()).await.0, StatusCode::OK);
}

#[tokio::test]
async fn saved_configuration_hides_credentials_and_blank_updates_keep_working_signatures() {
    let (state, _directory) = test_state().await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;
    let (status, saved) = save(&app, &cookie, configured()).await;
    assert_eq!(status, StatusCode::OK);
    assert_private_credentials(&saved);
    assert_eq!(saved["source"], "database");
    assert_eq!(saved["access_key_set"], true);
    assert_eq!(saved["secret_key_set"], true);
    assert_eq!(view(&app, &cookie).await, saved);
    let (status, ordinary_settings) = call(
        &app,
        json_req("GET", "/api/admin/settings", Some(&cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(ordinary_settings["settings"].get("storage:s3").is_none());
    assert_private_credentials(&ordinary_settings);

    // 省略与空白凭证都保留已有值；新 bucket/CDN 立刻参与后续签名。
    let mut updated = without_credentials(configured());
    updated["bucket"] = json!("next-bucket");
    updated["public_base"] = json!("https://cdn-next.example/media");
    assert_eq!(save(&app, &cookie, updated.clone()).await.0, StatusCode::OK);
    updated["access_key"] = json!("  ");
    updated["secret_key"] = json!("\t\n");
    let (status, saved) = save(&app, &cookie, updated).await;
    assert_eq!(status, StatusCode::OK);
    assert_private_credentials(&saved);
    assert_eq!(saved["access_key_set"], true);
    assert_eq!(saved["secret_key_set"], true);
    let (status, signed) = sign(&app, &cookie).await;
    assert_eq!(status, StatusCode::OK);
    assert!(signed["upload_url"]
        .as_str()
        .unwrap()
        .starts_with("https://objects.example/next-bucket/"));
    assert!(signed["upload_url"].as_str().unwrap().contains(ACCESS_KEY));
    assert!(!signed.to_string().contains(SECRET_KEY));
    assert!(signed["public_url"]
        .as_str()
        .unwrap()
        .starts_with("https://cdn-next.example/media/"));
}

#[tokio::test]
async fn invalid_configuration_is_atomic_and_credentials_clear_only_while_disabled() {
    let (state, _directory) = test_state().await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;
    assert_eq!(save(&app, &cookie, configured()).await.0, StatusCode::OK);
    let original = view(&app, &cookie).await;
    let mut invalid_endpoint = without_credentials(configured());
    invalid_endpoint["endpoint"] = json!("https://user:password@objects.example");
    let mut invalid_clear = without_credentials(configured());
    invalid_clear["clear_credentials"] = json!(true);
    let mut mixed_clear = configured();
    mixed_clear["enabled"] = json!(false);
    mixed_clear["clear_credentials"] = json!(true);
    for invalid in [invalid_endpoint, invalid_clear, mixed_clear] {
        let (status, error) = save(&app, &cookie, invalid).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_private_credentials(&error);
        assert_eq!(view(&app, &cookie).await, original);
    }
    let mut cleared = without_credentials(configured());
    cleared["enabled"] = json!(false);
    cleared["clear_credentials"] = json!(true);
    let (status, saved) = save(&app, &cookie, cleared.clone()).await;
    assert_eq!(status, StatusCode::OK);
    assert_private_credentials(&saved);
    assert_eq!(saved["enabled"], false);
    assert_eq!(saved["access_key_set"], false);
    assert_eq!(saved["secret_key_set"], false);
    let (status, signed) = sign(&app, &cookie).await;
    assert_eq!(status, StatusCode::OK);
    assert!(signed["upload_url"]
        .as_str()
        .unwrap()
        .starts_with("/api/admin/media/local/"));
    cleared["enabled"] = json!(true);
    cleared["clear_credentials"] = json!(false);
    assert_eq!(
        save(&app, &cookie, cleared).await.0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(view(&app, &cookie).await, saved);
}

#[tokio::test]
async fn database_disabled_configuration_suppresses_environment_fallback() {
    let _environment_lock = S3_ENV_LOCK.lock().await;
    let _environment = S3Environment::cleared();
    let (state, _directory) = test_state().await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;
    assert_eq!(view(&app, &cookie).await["source"], "none");
    for (key, value) in [
        ("S3_BUCKET", "environment-bucket"),
        ("S3_REGION", "us-east-1"),
        ("S3_ENDPOINT", "https://objects-env.example"),
        ("S3_PUBLIC_BASE", "https://cdn-env.example"),
        ("S3_ACCESS_KEY", ACCESS_KEY),
        ("S3_SECRET_KEY", SECRET_KEY),
    ] {
        std::env::set_var(key, value);
    }
    let environment = view(&app, &cookie).await;
    assert_eq!(environment["source"], "environment");
    assert_eq!(environment["access_key_set"], true);
    assert_eq!(environment["secret_key_set"], true);
    let (status, signed) = sign(&app, &cookie).await;
    assert_eq!(status, StatusCode::OK);
    assert!(signed["upload_url"]
        .as_str()
        .unwrap()
        .contains("environment-bucket/"));
    let mut disabled = without_credentials(configured());
    disabled["enabled"] = json!(false);
    disabled["clear_credentials"] = json!(true);
    let (status, saved) = save(&app, &cookie, disabled).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(saved["source"], "database");
    assert_eq!(saved["enabled"], false);
    assert_eq!(view(&app, &cookie).await, saved);
    let (status, signed) = sign(&app, &cookie).await;
    assert_eq!(status, StatusCode::OK);
    assert!(signed["public_url"]
        .as_str()
        .unwrap()
        .starts_with("/uploads/"));
}
