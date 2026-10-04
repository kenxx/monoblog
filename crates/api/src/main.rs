//! monoblog-api: 后台管理 API（Axum）。
//!
//! 两组接口（计划书第 6 章）：
//! - `/api/admin/*`：需登录会话（HttpOnly Cookie），作者全权；
//! - 公开 API：第 1 步暂无（公开站是静态的，评论是 P1）。
//!
//! 环境变量：
//! - `DATABASE_URL`：默认 `sqlite:monoblog.db`（相对当前目录）
//! - `ADMIN_PASSWORD`：首次启动时播种单账号口令（>= 8 位）；已有账号后忽略
//! - `PORT`：默认 3000

use axum::{
    extract::{ConnectInfo, Path, Query, Request, State},
    http::{header, HeaderMap, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Json, Response},
    routing::{get, post},
    Router,
};
use monoblog_core::{auth, db, models::*, posts, Error};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    net::{IpAddr, SocketAddr},
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::sync::Mutex;

const SESSION_COOKIE: &str = "session";
/// 会话有效期：30 天。
const SESSION_TTL_SECS: i64 = 30 * 24 * 3600;
/// 登录限速：同一 IP 5 分钟内最多 10 次尝试。
const LOGIN_WINDOW: Duration = Duration::from_secs(300);
const LOGIN_MAX_ATTEMPTS: usize = 10;

#[derive(Clone)]
struct AppState {
    db: sqlx::SqlitePool,
    logins: Arc<Mutex<HashMap<IpAddr, Vec<Instant>>>>,
}

fn err(status: StatusCode, msg: impl Into<String>) -> (StatusCode, Json<Value>) {
    (status, Json(json!({ "error": msg.into() })))
}

fn err500(e: impl std::fmt::Display) -> (StatusCode, Json<Value>) {
    err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string())
}

fn map_core_err(e: Error) -> (StatusCode, Json<Value>) {
    match e {
        Error::InvalidInput(msg) => err(StatusCode::BAD_REQUEST, msg),
        Error::Auth(msg) => err(StatusCode::UNAUTHORIZED, msg),
        Error::Db(_) | Error::Migrate(_) => {
            eprintln!("internal error: {e}");
            err(StatusCode::INTERNAL_SERVER_ERROR, "internal error")
        }
    }
}

// ---------- 会话 Cookie ----------

fn session_token_from_headers(headers: &HeaderMap) -> Option<String> {
    let cookie = headers.get(header::COOKIE)?.to_str().ok()?;
    cookie.split(';').find_map(|part| {
        let (k, v) = part.trim().split_once('=')?;
        (k.trim() == SESSION_COOKIE).then(|| v.trim().to_string())
    })
}

fn set_session_cookie(token: &str, max_age_secs: i64) -> String {
    format!("{SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age_secs}")
}

fn clear_session_cookie() -> String {
    format!("{SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")
}

async fn require_auth(State(state): State<AppState>, req: Request, next: Next) -> Response {
    let ok = match session_token_from_headers(req.headers()) {
        Some(t) => auth::validate_session(&state.db, &t).await.unwrap_or(false),
        None => false,
    };
    if !ok {
        return err(StatusCode::UNAUTHORIZED, "unauthorized").into_response();
    }
    next.run(req).await
}

// ---------- 登录 / 登出 ----------

#[derive(Deserialize)]
struct LoginInput {
    password: String,
}

async fn login(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Json(body): Json<LoginInput>,
) -> impl IntoResponse {
    // 限速：先记一次，再判断是否超限。
    {
        let mut map = state.logins.lock().await;
        let now = Instant::now();
        let entry = map.entry(addr.ip()).or_default();
        entry.retain(|t| now.duration_since(*t) < LOGIN_WINDOW);
        if entry.len() >= LOGIN_MAX_ATTEMPTS {
            return err(
                StatusCode::TOO_MANY_REQUESTS,
                "too many login attempts, try again later",
            )
            .into_response();
        }
        entry.push(now);
    }

    let ok = match auth::verify_admin_password(&state.db, &body.password).await {
        Ok(v) => v,
        Err(e) => return map_core_err(e).into_response(),
    };
    if !ok {
        return err(StatusCode::UNAUTHORIZED, "invalid password").into_response();
    }

    match auth::create_session(&state.db, SESSION_TTL_SECS).await {
        Ok((token, expires_at)) => (
            [(header::SET_COOKIE, set_session_cookie(&token, SESSION_TTL_SECS))],
            Json(json!({ "ok": true, "expires_at": expires_at })),
        )
            .into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn logout(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    if let Some(token) = session_token_from_headers(&headers) {
        let _ = auth::delete_session(&state.db, &token).await;
    }
    (
        [(header::SET_COOKIE, clear_session_cookie())],
        Json(json!({ "ok": true })),
    )
        .into_response()
}

// ---------- 文章 CRUD ----------

#[derive(Deserialize)]
struct ListParams {
    status: Option<String>,
    q: Option<String>,
    limit: Option<i64>,
    offset: Option<i64>,
}

async fn list_posts(
    State(state): State<AppState>,
    Query(p): Query<ListParams>,
) -> impl IntoResponse {
    let limit = p.limit.unwrap_or(20);
    let offset = p.offset.unwrap_or(0);
    match posts::list_posts(&state.db, p.status.as_deref(), p.q.as_deref(), limit, offset).await {
        Ok((items, total)) => (StatusCode::OK, Json(json!({ "posts": items, "total": total }))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn create_post(
    State(state): State<AppState>,
    Json(input): Json<NewPost>,
) -> impl IntoResponse {
    match posts::create_post(&state.db, &input).await {
        Ok(post) => (StatusCode::CREATED, Json(json!(post))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn get_post(State(state): State<AppState>, Path(id): Path<i64>) -> impl IntoResponse {
    match posts::get_post(&state.db, id).await {
        Ok(Some(post)) => (StatusCode::OK, Json(json!(post))).into_response(),
        Ok(None) => err(StatusCode::NOT_FOUND, "post not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn update_post(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(patch): Json<PostPatch>,
) -> impl IntoResponse {
    match posts::update_post(&state.db, id, &patch).await {
        Ok(Some(post)) => (StatusCode::OK, Json(json!(post))).into_response(),
        Ok(None) => err(StatusCode::NOT_FOUND, "post not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn delete_post(State(state): State<AppState>, Path(id): Path<i64>) -> impl IntoResponse {
    match posts::delete_post(&state.db, id).await {
        Ok(true) => (StatusCode::OK, Json(json!({ "ok": true }))).into_response(),
        Ok(false) => err(StatusCode::NOT_FOUND, "post not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn publish_post(State(state): State<AppState>, Path(id): Path<i64>) -> impl IntoResponse {
    match posts::publish_post(&state.db, id).await {
        Ok(Some(post)) => (StatusCode::OK, Json(json!(post))).into_response(),
        Ok(None) => err(StatusCode::NOT_FOUND, "post not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn unpublish_post(State(state): State<AppState>, Path(id): Path<i64>) -> impl IntoResponse {
    match posts::unpublish_post(&state.db, id).await {
        Ok(Some(post)) => (StatusCode::OK, Json(json!(post))).into_response(),
        Ok(None) => err(StatusCode::NOT_FOUND, "post not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn healthz() -> impl IntoResponse {
    (StatusCode::OK, Json(json!({ "ok": true })))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let database_url =
        std::env::var("DATABASE_URL").unwrap_or_else(|_| "sqlite:monoblog.db".to_string());
    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(3000);

    let pool = db::connect(&database_url).await?;
    println!("database ready: {database_url}");

    // 单账号播种：库里没有 admin 行时，用 ADMIN_PASSWORD 创建。
    match auth::admin_password_hash(&pool).await? {
        Some(_) => println!("admin account exists"),
        None => {
            let pw = std::env::var("ADMIN_PASSWORD").map_err(|_| {
                anyhow::anyhow!("first run: set ADMIN_PASSWORD env (>= 8 chars) to create the admin account")
            })?;
            auth::ensure_admin(&pool, &pw).await?;
            println!("admin account created");
        }
    }

    let state = AppState {
        db: pool,
        logins: Arc::new(Mutex::new(HashMap::new())),
    };

    let admin = Router::new()
        .route("/posts", get(list_posts).post(create_post))
        .route("/posts/{id}", get(get_post).put(update_post).delete(delete_post))
        .route("/posts/{id}/publish", post(publish_post))
        .route("/posts/{id}/unpublish", post(unpublish_post))
        .route("/logout", post(logout))
        .route_layer(middleware::from_fn_with_state(state.clone(), require_auth));

    let app = Router::new()
        .route("/healthz", get(healthz))
        .route("/api/admin/login", post(login))
        .nest("/api/admin", admin)
        .with_state(state);

    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port)).await?;
    println!("monoblog-api listening on http://0.0.0.0:{port}");
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await?;
    Ok(())
}
