//! 共享临时数据库、身份会话与 HTTP 请求测试夹具。

use crate::{
    ai::{process::AiWorker, MAX_CONCURRENT as AI_MAX_CONCURRENT},
    auth::LOGIN_MAX_CONCURRENT,
    publishing::process::Publisher,
    state::AppState,
};
use axum::{
    body::Body,
    extract::ConnectInfo,
    http::{header, StatusCode},
    Router,
};
use monoblog_core::{auth as core_auth, db};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    net::SocketAddr,
    path::PathBuf,
    sync::Arc,
};
use tokio::sync::{Mutex, Semaphore};
use tower::ServiceExt;

mod ai;
mod article_gallery;
mod articles;
mod auth;
mod comments;
mod environment;
mod local_upload;
mod media;
mod media_prepare;
mod media_types;
mod navigation;
mod publishing;
mod settings;
mod slug;
mod static_site;
mod storage;
mod taxonomy;

async fn test_state_with_script(script: PathBuf) -> (AppState, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let url = format!("sqlite:{}/test.db", dir.path().display());
    let pool = db::connect(&url).await.unwrap();
    core_auth::ensure_admin(&pool, "password123").await.unwrap();
    let media_root = dir.path().join("data/uploads");
    std::fs::create_dir_all(&media_root).unwrap();
    let state = AppState {
        web_dir: Arc::new(dir.path().join("web")),
        db: pool,
        media_root: Arc::new(media_root),
        logins: Arc::new(Mutex::new(HashMap::new())),
        login_work: Arc::new(Semaphore::new(LOGIN_MAX_CONCURRENT)),
        ai_work: Arc::new(Semaphore::new(AI_MAX_CONCURRENT)),
        ai_worker: AiWorker::from_env(),
        publisher: Publisher::Script(script),
        build_lock: Arc::new(Mutex::new(())),
        cookie_secure: false,
        trusted_proxies: Arc::new(HashSet::new()),
    };
    (state, dir)
}

async fn test_state() -> (AppState, tempfile::TempDir) {
    test_state_with_script(PathBuf::from("/nonexistent/publish.sh")).await
}

fn with_ip(req: axum::http::Request<Body>, ip: [u8; 4]) -> axum::http::Request<Body> {
    let mut req = req;
    req.extensions_mut()
        .insert(ConnectInfo(SocketAddr::from((ip, 4321))));
    req
}

fn json_req(
    method: &str,
    uri: &str,
    cookie: Option<&str>,
    body: Option<Value>,
) -> axum::http::Request<Body> {
    let mut builder = axum::http::Request::builder()
        .uri(uri)
        .method(method)
        .header("content-type", "application/json");
    if let Some(c) = cookie {
        builder = builder.header("cookie", c);
    }
    let body = body
        .map(|v| Body::from(v.to_string()))
        .unwrap_or_else(Body::empty);
    with_ip(builder.body(body).unwrap(), [127, 0, 0, 1])
}

async fn call(app: &Router, req: axum::http::Request<Body>) -> (StatusCode, Value) {
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let v: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, v)
}

async fn login(app: &Router, password: &str, ip: [u8; 4]) -> (StatusCode, Option<String>) {
    let req = with_ip(
        axum::http::Request::builder()
            .uri("/api/admin/login")
            .method("POST")
            .header("content-type", "application/json")
            .body(Body::from(json!({ "password": password }).to_string()))
            .unwrap(),
        ip,
    );
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let cookie = resp
        .headers()
        .get(header::SET_COOKIE)
        .and_then(|h| h.to_str().ok())
        .and_then(|s| s.split(';').next())
        .map(|s| s.trim().to_string());
    (status, cookie)
}

async fn authed_cookie(app: &Router) -> String {
    let (status, cookie) = login(app, "password123", [127, 0, 0, 1]).await;
    assert_eq!(status, StatusCode::OK);
    cookie.expect("login must set cookie")
}
