//! monoblog-api: 后台管理 API + 公开评论 API（Axum）。
//!
//! 三组接口（计划书第 6 章）：
//! - `/api/admin/*`：需登录会话（HttpOnly Cookie），作者全权；
//! - `/api/public/posts/:slug/comments`：公开评论读写（评论需两级开关都开）；
//! - `/admin/*`：后台 SPA 静态托管（web/dist-admin 存在时）。
//!
//! 环境变量：
//! - `DATABASE_URL`：默认 `sqlite:monoblog.db`（相对当前目录）
//! - `ADMIN_PASSWORD`：首次启动时播种单账号口令（>= 8 位）；已有账号后忽略
//! - `PORT`：默认 3000
//! - `PUBLISH_SCRIPT`：覆盖发布脚本路径（默认按候选路径查找 scripts/publish.sh）
//! - S3_*：见 monoblog_core::s3（图床直传签名用）

use axum::{
    extract::{ConnectInfo, Path, Query, Request, State},
    http::{header, HeaderMap, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Json, Response},
    routing::{get, post, put},
    Router,
};
use monoblog_core::{
    albums, auth, categories, comments, db, media, posts, s3, settings, slug, tags, Error,
};
use monoblog_core::models::*;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    net::{IpAddr, SocketAddr},
    path::PathBuf,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::sync::Mutex;
use tower_http::services::{ServeDir, ServeFile};

const SESSION_COOKIE: &str = "session";
/// 会话有效期：30 天。
const SESSION_TTL_SECS: i64 = 30 * 24 * 3600;
/// 登录限速：同一 IP 5 分钟内最多 10 次尝试。
const LOGIN_WINDOW: Duration = Duration::from_secs(300);
const LOGIN_MAX_ATTEMPTS: usize = 10;
/// 发布脚本超时：10 分钟。
const BUILD_TIMEOUT: Duration = Duration::from_secs(600);
/// 构建记录保留条数。
const BUILD_HISTORY_MAX: usize = 20;

#[derive(Clone)]
struct AppState {
    db: sqlx::SqlitePool,
    logins: Arc<Mutex<HashMap<IpAddr, Vec<Instant>>>>,
    script_path: PathBuf,
}

fn err(status: StatusCode, msg: impl Into<String>) -> (StatusCode, Json<Value>) {
    (status, Json(json!({ "error": msg.into() })))
}

fn map_core_err(e: Error) -> (StatusCode, Json<Value>) {
    match e {
        Error::InvalidInput(msg) => err(StatusCode::BAD_REQUEST, msg),
        Error::Auth(msg) => err(StatusCode::UNAUTHORIZED, msg),
        Error::RateLimited(msg) => err(StatusCode::TOO_MANY_REQUESTS, msg),
        Error::S3NotConfigured(msg) => err(StatusCode::SERVICE_UNAVAILABLE, msg),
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

/// 文章详情（含标签）。
async fn post_detail_or_404(
    state: &AppState,
    id: i64,
) -> Result<PostDetail, (StatusCode, Json<Value>)> {
    match posts::get_post_detail(&state.db, id).await {
        Ok(Some(d)) => Ok(d),
        Ok(None) => Err(err(StatusCode::NOT_FOUND, "post not found")),
        Err(e) => Err(map_core_err(e)),
    }
}

async fn create_post(
    State(state): State<AppState>,
    Json(input): Json<NewPost>,
) -> impl IntoResponse {
    let post = match posts::create_post(&state.db, &input).await {
        Ok(p) => p,
        Err(e) => return map_core_err(e).into_response(),
    };
    match post_detail_or_404(&state, post.id).await {
        Ok(d) => (StatusCode::CREATED, Json(json!(d))).into_response(),
        Err(e) => e.into_response(),
    }
}

async fn get_post(State(state): State<AppState>, Path(id): Path<i64>) -> impl IntoResponse {
    match post_detail_or_404(&state, id).await {
        Ok(d) => (StatusCode::OK, Json(json!(d))).into_response(),
        Err(e) => e.into_response(),
    }
}

async fn update_post(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(patch): Json<PostPatch>,
) -> impl IntoResponse {
    match posts::update_post(&state.db, id, &patch).await {
        Ok(Some(_)) => match post_detail_or_404(&state, id).await {
            Ok(d) => (StatusCode::OK, Json(json!(d))).into_response(),
            Err(e) => e.into_response(),
        },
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
        Ok(Some(_)) => match post_detail_or_404(&state, id).await {
            Ok(d) => (StatusCode::OK, Json(json!(d))).into_response(),
            Err(e) => e.into_response(),
        },
        Ok(None) => err(StatusCode::NOT_FOUND, "post not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn unpublish_post(State(state): State<AppState>, Path(id): Path<i64>) -> impl IntoResponse {
    match posts::unpublish_post(&state.db, id).await {
        Ok(Some(_)) => match post_detail_or_404(&state, id).await {
            Ok(d) => (StatusCode::OK, Json(json!(d))).into_response(),
            Err(e) => e.into_response(),
        },
        Ok(None) => err(StatusCode::NOT_FOUND, "post not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

/// 自定义导航页列表（is_page = 1，含草稿）。
async fn list_pages(State(state): State<AppState>) -> impl IntoResponse {
    match posts::list_pages(&state.db, false).await {
        Ok(pages) => (StatusCode::OK, Json(json!({ "pages": pages }))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

// ---------- 分类 ----------

async fn list_categories(State(state): State<AppState>) -> impl IntoResponse {
    match categories::list_categories(&state.db).await {
        Ok(items) => (StatusCode::OK, Json(json!({ "categories": items }))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn create_category(
    State(state): State<AppState>,
    Json(input): Json<NewCategory>,
) -> impl IntoResponse {
    match categories::create_category(&state.db, &input).await {
        Ok(c) => (StatusCode::CREATED, Json(json!(c))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn update_category(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(patch): Json<CategoryPatch>,
) -> impl IntoResponse {
    match categories::update_category(&state.db, id, &patch).await {
        Ok(Some(c)) => (StatusCode::OK, Json(json!(c))).into_response(),
        Ok(None) => err(StatusCode::NOT_FOUND, "category not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn delete_category(State(state): State<AppState>, Path(id): Path<i64>) -> impl IntoResponse {
    match categories::delete_category(&state.db, id).await {
        Ok(true) => (StatusCode::OK, Json(json!({ "ok": true }))).into_response(),
        Ok(false) => err(StatusCode::NOT_FOUND, "category not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

// ---------- 标签 ----------

async fn list_tags(State(state): State<AppState>) -> impl IntoResponse {
    match tags::list_tags(&state.db).await {
        Ok(items) => (StatusCode::OK, Json(json!({ "tags": items }))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn create_tag(
    State(state): State<AppState>,
    Json(input): Json<NewTag>,
) -> impl IntoResponse {
    match tags::create_tag(&state.db, &input).await {
        Ok(t) => (StatusCode::CREATED, Json(json!(t))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn update_tag(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(patch): Json<TagPatch>,
) -> impl IntoResponse {
    match tags::update_tag(&state.db, id, &patch).await {
        Ok(Some(t)) => (StatusCode::OK, Json(json!(t))).into_response(),
        Ok(None) => err(StatusCode::NOT_FOUND, "tag not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn delete_tag(State(state): State<AppState>, Path(id): Path<i64>) -> impl IntoResponse {
    match tags::delete_tag(&state.db, id).await {
        Ok(true) => (StatusCode::OK, Json(json!({ "ok": true }))).into_response(),
        Ok(false) => err(StatusCode::NOT_FOUND, "tag not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

#[derive(Deserialize)]
struct MergeTagsInput {
    from_id: i64,
    to_id: i64,
}

async fn merge_tags(
    State(state): State<AppState>,
    Json(input): Json<MergeTagsInput>,
) -> impl IntoResponse {
    match tags::merge_tags(&state.db, input.from_id, input.to_id).await {
        Ok(()) => (StatusCode::OK, Json(json!({ "ok": true }))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

// ---------- 图床（S3 直传签名 + 登记） ----------

#[derive(Deserialize)]
struct SignInput {
    filename: String,
    content_type: Option<String>,
    /// image | file（默认 image）
    kind: Option<String>,
    /// 给出则 key 走 album/<slug>/ 前缀（相册照片）；缺省走 media/YYYY/MM/
    album_slug: Option<String>,
}

async fn media_sign(Json(input): Json<SignInput>) -> impl IntoResponse {
    let filename = input.filename.trim();
    if filename.is_empty() {
        return err(StatusCode::BAD_REQUEST, "filename must not be empty").into_response();
    }
    let kind = input.kind.clone().unwrap_or_else(|| "image".into());
    if !media::valid_kind(&kind) {
        return err(StatusCode::BAD_REQUEST, "kind must be image|file").into_response();
    }
    let content_type = input
        .content_type
        .clone()
        .unwrap_or_else(|| "application/octet-stream".into());
    let key = match &input.album_slug {
        Some(s) => {
            let s = s.trim().to_lowercase();
            if !slug::valid_slug(&s) {
                return err(StatusCode::BAD_REQUEST, "invalid album_slug").into_response();
            }
            s3::album_key(&s, filename)
        }
        None => s3::media_key(filename),
    };
    let cfg = match s3::S3Config::from_env() {
        Ok(c) => c,
        Err(e) => return map_core_err(e).into_response(), // 503，明示缺凭证
    };
    let p = s3::presign_put(&cfg, &key, &content_type);
    (
        StatusCode::OK,
        Json(json!({
            "upload_url": p.upload_url,
            "key": p.key,
            "public_url": p.public_url,
            "expires_in": p.expires_in,
        })),
    )
        .into_response()
}

async fn media_complete(
    State(state): State<AppState>,
    Json(input): Json<NewMedia>,
) -> impl IntoResponse {
    match media::register_media(&state.db, &input).await {
        Ok(m) => (StatusCode::CREATED, Json(json!(m))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

// ---------- 相册 / 照片 ----------

async fn list_albums(State(state): State<AppState>) -> impl IntoResponse {
    match albums::list_albums(&state.db).await {
        Ok(items) => (StatusCode::OK, Json(json!({ "albums": items }))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn create_album(
    State(state): State<AppState>,
    Json(input): Json<NewAlbum>,
) -> impl IntoResponse {
    match albums::create_album(&state.db, &input).await {
        Ok(a) => (StatusCode::CREATED, Json(json!(a))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn update_album(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(patch): Json<AlbumPatch>,
) -> impl IntoResponse {
    match albums::update_album(&state.db, id, &patch).await {
        Ok(Some(a)) => (StatusCode::OK, Json(json!(a))).into_response(),
        Ok(None) => err(StatusCode::NOT_FOUND, "album not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn delete_album(State(state): State<AppState>, Path(id): Path<i64>) -> impl IntoResponse {
    match albums::delete_album(&state.db, id).await {
        Ok(true) => (StatusCode::OK, Json(json!({ "ok": true }))).into_response(),
        Ok(false) => err(StatusCode::NOT_FOUND, "album not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn list_album_photos(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> impl IntoResponse {
    if let Err(e) = ensure_album(&state, id).await {
        return e.into_response();
    }
    match albums::list_photos(&state.db, id).await {
        Ok(items) => (StatusCode::OK, Json(json!({ "photos": items }))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn ensure_album(state: &AppState, id: i64) -> Result<(), (StatusCode, Json<Value>)> {
    match albums::get_album(&state.db, id).await {
        Ok(Some(_)) => Ok(()),
        Ok(None) => Err(err(StatusCode::NOT_FOUND, "album not found")),
        Err(e) => Err(map_core_err(e)),
    }
}

async fn create_album_photo(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(input): Json<NewPhoto>,
) -> impl IntoResponse {
    match albums::create_photo(&state.db, id, &input).await {
        Ok(p) => (StatusCode::CREATED, Json(json!(p))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn update_photo(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(patch): Json<PhotoPatch>,
) -> impl IntoResponse {
    match albums::update_photo(&state.db, id, &patch).await {
        Ok(Some(p)) => (StatusCode::OK, Json(json!(p))).into_response(),
        Ok(None) => err(StatusCode::NOT_FOUND, "photo not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn delete_photo(State(state): State<AppState>, Path(id): Path<i64>) -> impl IntoResponse {
    match albums::delete_photo(&state.db, id).await {
        Ok(true) => (StatusCode::OK, Json(json!({ "ok": true }))).into_response(),
        Ok(false) => err(StatusCode::NOT_FOUND, "photo not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

#[derive(Deserialize)]
struct CoverInput {
    photo_id: i64,
}

async fn set_album_cover(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(input): Json<CoverInput>,
) -> impl IntoResponse {
    match albums::set_cover(&state.db, id, input.photo_id).await {
        Ok(Some(a)) => (StatusCode::OK, Json(json!(a))).into_response(),
        Ok(None) => err(StatusCode::NOT_FOUND, "album not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

// ---------- 评论审核（后台） ----------

#[derive(Deserialize)]
struct CommentsQuery {
    status: Option<String>,
}

async fn admin_list_comments(
    State(state): State<AppState>,
    Query(q): Query<CommentsQuery>,
) -> impl IntoResponse {
    match comments::list_comments(&state.db, q.status.as_deref()).await {
        Ok(rows) => {
            let items: Vec<Value> = rows
                .iter()
                .map(|c| {
                    json!({
                        "id": c.id,
                        "post_id": c.post_id,
                        "post_title": c.post_title,
                        "author_name": c.author_name,
                        "content": c.content,
                        "status": c.status,
                        "created_at": c.created_at,
                    })
                })
                .collect();
            (StatusCode::OK, Json(json!({ "comments": items }))).into_response()
        }
        Err(e) => map_core_err(e).into_response(),
    }
}

fn parse_moderation_action(action: &str) -> Result<CommentStatus, (StatusCode, Json<Value>)> {
    match action {
        "approve" => Ok(CommentStatus::Approved),
        "reject" => Ok(CommentStatus::Rejected),
        "spam" => Ok(CommentStatus::Spam),
        _ => Err(err(
            StatusCode::BAD_REQUEST,
            "action must be approve|reject|spam",
        )),
    }
}

async fn moderate_comment(
    State(state): State<AppState>,
    Path((id, action)): Path<(i64, String)>,
) -> impl IntoResponse {
    let status = match parse_moderation_action(&action) {
        Ok(s) => s,
        Err(e) => return e.into_response(),
    };
    match comments::set_comment_status(&state.db, id, status).await {
        Ok(Some(c)) => (StatusCode::OK, Json(json!(c))).into_response(),
        Ok(None) => err(StatusCode::NOT_FOUND, "comment not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

#[derive(Deserialize)]
struct BatchInput {
    ids: Vec<i64>,
    action: String,
}

async fn batch_moderate(
    State(state): State<AppState>,
    Json(input): Json<BatchInput>,
) -> impl IntoResponse {
    let status = match parse_moderation_action(&input.action) {
        Ok(s) => s,
        Err(e) => return e.into_response(),
    };
    match comments::batch_set_status(&state.db, &input.ids, status).await {
        Ok(n) => (StatusCode::OK, Json(json!({ "ok": true, "updated": n }))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

// ---------- 设置 ----------

/// 允许通过 API 读写的设置白名单。
const SETTINGS_WHITELIST: &[&str] = &[
    "site_title",
    "site_subtitle",
    "comments_default",
    "cdn_url",
    "posts_per_page",
];

async fn get_settings(State(state): State<AppState>) -> impl IntoResponse {
    match settings::get_many(&state.db, SETTINGS_WHITELIST).await {
        Ok(map) => (StatusCode::OK, Json(json!({ "settings": map }))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn put_settings(
    State(state): State<AppState>,
    Json(input): Json<HashMap<String, String>>,
) -> impl IntoResponse {
    for key in input.keys() {
        if !SETTINGS_WHITELIST.contains(&key.as_str()) {
            return err(StatusCode::BAD_REQUEST, format!("unknown setting: {key}"))
                .into_response();
        }
    }
    if let Some(v) = input.get("site_title") {
        let n = v.chars().count();
        if n == 0 || n > 200 {
            return err(
                StatusCode::BAD_REQUEST,
                "site_title must be 1-200 characters",
            )
            .into_response();
        }
    }
    if let Some(v) = input.get("site_subtitle") {
        if v.chars().count() > 500 {
            return err(StatusCode::BAD_REQUEST, "site_subtitle too long").into_response();
        }
    }
    if let Some(v) = input.get("comments_default") {
        if v != "0" && v != "1" {
            return err(
                StatusCode::BAD_REQUEST,
                "comments_default must be 0|1",
            )
            .into_response();
        }
    }
    if let Some(v) = input.get("cdn_url") {
        if v.chars().count() > 500 {
            return err(StatusCode::BAD_REQUEST, "cdn_url too long").into_response();
        }
    }
    if let Some(v) = input.get("posts_per_page") {
        match v.parse::<i64>() {
            Ok(n) if (1..=100).contains(&n) => {}
            _ => {
                return err(
                    StatusCode::BAD_REQUEST,
                    "posts_per_page must be an integer 1-100",
                )
                .into_response()
            }
        }
    }
    for (k, v) in &input {
        if let Err(e) = settings::set_setting(&state.db, k, v).await {
            return map_core_err(e).into_response();
        }
    }
    (StatusCode::OK, Json(json!({ "ok": true }))).into_response()
}

// ---------- 发布构建 ----------

/// 解析构建输出里的 PAGES=n / WARNINGS=n。
fn parse_build_stats(output: &str) -> (Option<i64>, Option<i64>) {
    let mut pages = None;
    let mut warnings = None;
    for line in output.lines() {
        let line = line.trim();
        if let Some(v) = line.strip_prefix("PAGES=") {
            pages = v.trim().parse::<i64>().ok();
        } else if let Some(v) = line.strip_prefix("WARNINGS=") {
            warnings = v.trim().parse::<i64>().ok();
        }
    }
    (pages, warnings)
}

fn tail_chars(s: &str, n: usize) -> String {
    let chars: Vec<char> = s.chars().collect();
    let start = chars.len().saturating_sub(n);
    chars[start..].iter().collect()
}

/// 查找发布脚本：`PUBLISH_SCRIPT` 环境变量优先，否则按候选路径找。
fn resolve_publish_script() -> PathBuf {
    if let Ok(p) = std::env::var("PUBLISH_SCRIPT") {
        let p = PathBuf::from(p);
        if p.is_file() {
            return p;
        }
    }
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            // 相对可执行文件：target/debug/monoblog-api → 仓库根 = ../../scripts/publish.sh
            candidates.push(dir.join("../../scripts/publish.sh"));
            candidates.push(dir.join("../scripts/publish.sh"));
            candidates.push(dir.join("scripts/publish.sh"));
        }
    }
    // 相对当前目录
    candidates.push(PathBuf::from("scripts/publish.sh"));
    candidates
        .into_iter()
        .find(|p| p.is_file())
        .unwrap_or_else(|| PathBuf::from("scripts/publish.sh"))
}

async fn build_site(State(state): State<AppState>) -> impl IntoResponse {
    if !state.script_path.is_file() {
        return err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!(
                "publish script not found: {} (set PUBLISH_SCRIPT to override)",
                state.script_path.display()
            ),
        )
        .into_response();
    }

    let started_at = monoblog_core::utc_now_iso();
    let t0 = Instant::now();
    let mut cmd = tokio::process::Command::new("bash");
    cmd.arg(&state.script_path);
    // 脚本在 <root>/scripts/publish.sh，构建要在仓库根跑。
    // script_path 若是相对路径（相对当前目录找到的），说明 cwd 本来就是仓库根，无需设置。
    if let Some(scripts_dir) = state.script_path.parent() {
        if let Some(root) = scripts_dir.parent() {
            if !root.as_os_str().is_empty() {
                cmd.current_dir(root);
            }
        }
    }

    let outcome = tokio::time::timeout(BUILD_TIMEOUT, cmd.output()).await;
    let duration_ms = t0.elapsed().as_millis() as i64;
    let (ok, pages, warnings, exit_code, log) = match outcome {
        Err(_) => (
            false,
            None,
            None,
            None,
            "build timed out after 10 minutes".to_string(),
        ),
        Ok(Err(e)) => (
            false,
            None,
            None,
            None,
            format!("failed to run publish script: {e}"),
        ),
        Ok(Ok(output)) => {
            let mut log = String::from_utf8_lossy(&output.stdout).into_owned();
            let stderr = String::from_utf8_lossy(&output.stderr);
            if !stderr.trim().is_empty() {
                log.push_str("\n--- stderr ---\n");
                log.push_str(&stderr);
            }
            let (pages, warnings) = parse_build_stats(&log);
            (
                output.status.success(),
                pages,
                warnings,
                output.status.code(),
                log,
            )
        }
    };

    // 写构建记录：build:last（最近一次）与 build:history（最多保留 20 条）。
    let record = json!({
        "started_at": started_at,
        "duration_ms": duration_ms,
        "ok": ok,
        "pages": pages,
        "warnings": warnings,
        "exit_code": exit_code,
    });
    let record_str = record.to_string();
    if let Err(e) = settings::set_setting(&state.db, "build:last", &record_str).await {
        eprintln!("failed to save build:last: {e}");
    }
    let mut history: Vec<Value> = settings::get_setting(&state.db, "build:history")
        .await
        .ok()
        .flatten()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    history.insert(0, record);
    history.truncate(BUILD_HISTORY_MAX);
    if let Err(e) = settings::set_setting(
        &state.db,
        "build:history",
        &serde_json::to_string(&history).unwrap_or_default(),
    )
    .await
    {
        eprintln!("failed to save build:history: {e}");
    }

    (
        StatusCode::OK,
        Json(json!({
            "ok": ok,
            "duration_ms": duration_ms,
            "pages": pages,
            "warnings": warnings,
            "log": tail_chars(&log, 20000),
        })),
    )
        .into_response()
}

async fn list_builds(State(state): State<AppState>) -> impl IntoResponse {
    let history: Vec<Value> = settings::get_setting(&state.db, "build:history")
        .await
        .ok()
        .flatten()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    let last: Option<Value> = settings::get_setting(&state.db, "build:last")
        .await
        .ok()
        .flatten()
        .and_then(|s| serde_json::from_str(&s).ok());
    (
        StatusCode::OK,
        Json(json!({ "builds": history, "last": last })),
    )
        .into_response()
}

// ---------- 公开评论 ----------

/// 取出可评论的文章：存在、已发布、评论两级开关都开；否则 404。
async fn commentable_post(
    state: &AppState,
    slug: &str,
) -> Result<Post, (StatusCode, Json<Value>)> {
    let post = match posts::get_post_by_slug(&state.db, slug).await {
        Ok(Some(p)) => p,
        Ok(None) => return Err(err(StatusCode::NOT_FOUND, "post not found")),
        Err(e) => return Err(map_core_err(e)),
    };
    if post.status_enum() != Some(PostStatus::Published) {
        return Err(err(StatusCode::NOT_FOUND, "post not found"));
    }
    match posts::comments_effective(&state.db, &post).await {
        Ok(true) => Ok(post),
        Ok(false) => Err(err(StatusCode::NOT_FOUND, "comments not enabled")),
        Err(e) => Err(map_core_err(e)),
    }
}

async fn public_list_comments(
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> impl IntoResponse {
    let post = match commentable_post(&state, &slug).await {
        Ok(p) => p,
        Err(e) => return e.into_response(),
    };
    match comments::list_approved_comments(&state.db, post.id).await {
        Ok(items) => (StatusCode::OK, Json(json!({ "comments": items }))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

#[derive(Deserialize)]
struct PublicCommentInput {
    author_name: String,
    author_email: Option<String>,
    content: String,
}

async fn public_submit_comment(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Path(slug): Path<String>,
    Json(input): Json<PublicCommentInput>,
) -> impl IntoResponse {
    let post = match commentable_post(&state, &slug).await {
        Ok(p) => p,
        Err(e) => return e.into_response(),
    };
    let nc = NewComment {
        author_name: input.author_name,
        author_email: input.author_email,
        content: input.content,
    };
    match comments::submit_comment(&state.db, post.id, &nc, &addr.ip().to_string()).await {
        Ok(_) => (
            StatusCode::CREATED,
            Json(json!({ "ok": true, "message": "已提交，审核后展示" })),
        )
            .into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn healthz() -> impl IntoResponse {
    (StatusCode::OK, Json(json!({ "ok": true })))
}

// ---------- 后台 SPA 托管 ----------

/// 按候选路径找 web/dist-admin：
/// 相对可执行文件 ../web/dist-admin、相对可执行文件 web/dist-admin、
/// 相对当前目录 web/dist-admin。
fn find_admin_dist() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("../web/dist-admin"));
            candidates.push(dir.join("web/dist-admin"));
        }
    }
    candidates.push(PathBuf::from("web/dist-admin"));
    candidates.into_iter().find(|p| p.is_dir())
}

fn admin_router(state: &AppState) -> Router<AppState> {
    Router::new()
        .route("/posts", get(list_posts).post(create_post))
        .route("/posts/{id}", get(get_post).put(update_post).delete(delete_post))
        .route("/posts/{id}/publish", post(publish_post))
        .route("/posts/{id}/unpublish", post(unpublish_post))
        .route("/pages", get(list_pages))
        .route("/categories", get(list_categories).post(create_category))
        .route(
            "/categories/{id}",
            put(update_category).delete(delete_category),
        )
        .route("/tags", get(list_tags).post(create_tag))
        .route("/tags/merge", post(merge_tags))
        .route(
            "/tags/{id}",
            put(update_tag).delete(delete_tag),
        )
        .route("/media/sign", post(media_sign))
        .route("/media/complete", post(media_complete))
        .route("/albums", get(list_albums).post(create_album))
        .route(
            "/albums/{id}",
            put(update_album).delete(delete_album),
        )
        .route(
            "/albums/{id}/photos",
            get(list_album_photos).post(create_album_photo),
        )
        .route("/albums/{id}/cover", post(set_album_cover))
        .route(
            "/photos/{id}",
            put(update_photo).delete(delete_photo),
        )
        .route("/comments", get(admin_list_comments))
        .route("/comments/batch", post(batch_moderate))
        .route("/comments/{id}/{action}", post(moderate_comment))
        .route("/settings", get(get_settings).put(put_settings))
        .route("/build", post(build_site))
        .route("/builds", get(list_builds))
        .route("/logout", post(logout))
        .route_layer(middleware::from_fn_with_state(state.clone(), require_auth))
}

fn build_router(state: AppState) -> Router {
    let admin = admin_router(&state);
    let mut app = Router::new()
        .route("/healthz", get(healthz))
        .route("/api/admin/login", post(login))
        .route(
            "/api/public/posts/{slug}/comments",
            get(public_list_comments).post(public_submit_comment),
        )
        .nest("/api/admin", admin)
        .with_state(state);

    match find_admin_dist() {
        Some(dist) => {
            // SPA fallback：未命中静态文件时回退到 admin.html（前端路由接管），
            // 用 fallback（而非 not_found_service）以保持 200 状态码。
            let svc =
                ServeDir::new(&dist).fallback(ServeFile::new(dist.join("admin.html")));
            app = app.nest_service("/admin", svc);
            println!("admin SPA: serving {} at /admin/*", dist.display());
        }
        None => {
            eprintln!("warn: web/dist-admin not found; /admin/* is disabled");
        }
    }
    app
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
        script_path: resolve_publish_script(),
    };
    println!("publish script: {}", state.script_path.display());

    let app = build_router(state);
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port)).await?;
    println!("monoblog-api listening on http://0.0.0.0:{port}");
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use tower::ServiceExt;

    async fn test_state_with_script(script: PathBuf) -> (AppState, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let url = format!("sqlite:{}/test.db", dir.path().display());
        let pool = db::connect(&url).await.unwrap();
        auth::ensure_admin(&pool, "password123").await.unwrap();
        let state = AppState {
            db: pool,
            logins: Arc::new(Mutex::new(HashMap::new())),
            script_path: script,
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
        let body = body.map(|v| Body::from(v.to_string())).unwrap_or_else(Body::empty);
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

    #[tokio::test]
    async fn login_ok_wrong_password_and_rate_limit() {
        let (state, _dir) = test_state().await;
        let app = build_router(state);

        // 成功
        let (status, cookie) = login(&app, "password123", [127, 0, 0, 2]).await;
        assert_eq!(status, StatusCode::OK);
        assert!(cookie.unwrap().starts_with("session="));

        // 错误口令 → 401
        let (status, _) = login(&app, "wrong", [127, 0, 0, 3]).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        // 同一 IP 10 次错误后第 11 次 → 429
        let ip = [127, 0, 0, 4];
        for _ in 0..10 {
            let (s, _) = login(&app, "wrong", ip).await;
            assert_eq!(s, StatusCode::UNAUTHORIZED);
        }
        let (s, _) = login(&app, "wrong", ip).await;
        assert_eq!(s, StatusCode::TOO_MANY_REQUESTS);
    }

    #[tokio::test]
    async fn auth_required_for_admin() {
        let (state, _dir) = test_state().await;
        let app = build_router(state);
        let (status, _) = call(&app, json_req("GET", "/api/admin/posts", None, None)).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn post_crud_publish_unpublish() {
        let (state, _dir) = test_state().await;
        let app = build_router(state);
        let cookie = authed_cookie(&app).await;

        // 新建（含标签与开关）
        let (status, v) = call(
            &app,
            json_req(
                "POST",
                "/api/admin/posts",
                Some(&cookie),
                Some(json!({
                    "title": "第一篇",
                    "content_md": "# hi",
                    "tags": [],
                    "comments_enabled": true,
                    "is_page": false,
                    "nav_order": 5
                })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
        let id = v["id"].as_i64().unwrap();
        assert_eq!(v["tags"], json!([]));
        assert_eq!(v["comments_enabled"], json!(true));
        assert_eq!(v["nav_order"], json!(5));

        // 详情含 tags
        let (status, v) = call(
            &app,
            json_req("GET", &format!("/api/admin/posts/{id}"), Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert!(v.get("tags").is_some());

        // 更新
        let (status, v) = call(
            &app,
            json_req(
                "PUT",
                &format!("/api/admin/posts/{id}"),
                Some(&cookie),
                Some(json!({ "title": "改名了" })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(v["title"], json!("改名了"));

        // 发布 / 撤回
        let (status, v) = call(
            &app,
            json_req("POST", &format!("/api/admin/posts/{id}/publish"), Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(v["status"], json!("published"));
        let (status, v) = call(
            &app,
            json_req("POST", &format!("/api/admin/posts/{id}/unpublish"), Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(v["status"], json!("draft"));

        // 删除
        let (status, _) = call(
            &app,
            json_req("DELETE", &format!("/api/admin/posts/{id}"), Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let (status, _) = call(
            &app,
            json_req("GET", &format!("/api/admin/posts/{id}"), Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn pages_endpoint_lists_only_pages() {
        let (state, _dir) = test_state().await;
        let app = build_router(state);
        let cookie = authed_cookie(&app).await;

        for (title, is_page) in [("关于", true), ("文章", false)] {
            let (status, _) = call(
                &app,
                json_req(
                    "POST",
                    "/api/admin/posts",
                    Some(&cookie),
                    Some(json!({ "title": title, "is_page": is_page })),
                ),
            )
            .await;
            assert_eq!(status, StatusCode::CREATED);
        }
        let (status, v) = call(
            &app,
            json_req("GET", "/api/admin/pages", Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let pages = v["pages"].as_array().unwrap();
        assert_eq!(pages.len(), 1);
        assert_eq!(pages[0]["title"], json!("关于"));
    }

    #[tokio::test]
    async fn category_crud() {
        let (state, _dir) = test_state().await;
        let app = build_router(state);
        let cookie = authed_cookie(&app).await;

        let (status, v) = call(
            &app,
            json_req(
                "POST",
                "/api/admin/categories",
                Some(&cookie),
                Some(json!({ "name": "Tech", "sort_order": 1 })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
        let id = v["id"].as_i64().unwrap();
        assert_eq!(v["slug"], json!("tech"));

        let (status, v) = call(
            &app,
            json_req("GET", "/api/admin/categories", Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(v["categories"].as_array().unwrap().len(), 1);

        let (status, v) = call(
            &app,
            json_req(
                "PUT",
                &format!("/api/admin/categories/{id}"),
                Some(&cookie),
                Some(json!({ "name": "Technology" })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(v["name"], json!("Technology"));

        let (status, _) = call(
            &app,
            json_req("DELETE", &format!("/api/admin/categories/{id}"), Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let (status, _) = call(
            &app,
            json_req("DELETE", &format!("/api/admin/categories/{id}"), Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn tag_crud_and_merge() {
        let (state, _dir) = test_state().await;
        let app = build_router(state);
        let cookie = authed_cookie(&app).await;

        async fn mk_tag(app: &Router, cookie: &str, name: &str) -> i64 {
            let (status, v) = call(
                app,
                json_req(
                    "POST",
                    "/api/admin/tags",
                    Some(cookie),
                    Some(json!({ "name": name })),
                ),
            )
            .await;
            assert_eq!(status, StatusCode::CREATED);
            v["id"].as_i64().unwrap()
        }
        let t1 = mk_tag(&app, &cookie, "rust").await;
        let t2 = mk_tag(&app, &cookie, "rust-lang").await;

        // 文章打上 t1
        let (status, v) = call(
            &app,
            json_req(
                "POST",
                "/api/admin/posts",
                Some(&cookie),
                Some(json!({ "title": "t", "tags": [t1] })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
        let pid = v["id"].as_i64().unwrap();

        // 合并 t1 → t2
        let (status, _) = call(
            &app,
            json_req(
                "POST",
                "/api/admin/tags/merge",
                Some(&cookie),
                Some(json!({ "from_id": t1, "to_id": t2 })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);

        let (status, v) = call(
            &app,
            json_req("GET", &format!("/api/admin/posts/{pid}"), Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(v["tags"].as_array().unwrap().len(), 1);
        assert_eq!(v["tags"][0]["id"], json!(t2));

        // 自合并 → 400
        let (status, _) = call(
            &app,
            json_req(
                "POST",
                "/api/admin/tags/merge",
                Some(&cookie),
                Some(json!({ "from_id": t2, "to_id": t2 })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn media_sign_503_without_s3_and_complete() {
        for v in ["S3_BUCKET", "S3_ACCESS_KEY", "S3_SECRET_KEY", "S3_ENDPOINT"] {
            std::env::remove_var(v);
        }
        let (state, _dir) = test_state().await;
        let app = build_router(state);
        let cookie = authed_cookie(&app).await;

        // 未配 S3 → 503 明示
        let (status, v) = call(
            &app,
            json_req(
                "POST",
                "/api/admin/media/sign",
                Some(&cookie),
                Some(json!({ "filename": "pic.png", "content_type": "image/png", "kind": "image" })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert!(v["error"].as_str().unwrap().contains("S3_BUCKET"));

        // 登记不需要 S3 凭证 → 201
        let (status, v) = call(
            &app,
            json_req(
                "POST",
                "/api/admin/media/complete",
                Some(&cookie),
                Some(json!({
                    "key": "media/2026/10/ab-pic.png",
                    "url": "https://cdn.example/media/2026/10/ab-pic.png",
                    "kind": "image",
                    "size": 42
                })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
        assert_eq!(v["s3_key"], json!("media/2026/10/ab-pic.png"));

        // kind 非法 → 400
        let (status, _) = call(
            &app,
            json_req(
                "POST",
                "/api/admin/media/complete",
                Some(&cookie),
                Some(json!({ "key": "k", "url": "u", "kind": "video" })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn album_photo_cover_flow() {
        let (state, _dir) = test_state().await;
        let app = build_router(state);
        let cookie = authed_cookie(&app).await;

        let (status, v) = call(
            &app,
            json_req(
                "POST",
                "/api/admin/albums",
                Some(&cookie),
                Some(json!({ "name": "旅行" })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
        let aid = v["id"].as_i64().unwrap();

        let mut photo_ids = vec![];
        for (i, key) in ["a/1.jpg", "a/2.jpg"].iter().enumerate() {
            let (status, v) = call(
                &app,
                json_req(
                    "POST",
                    &format!("/api/admin/albums/{aid}/photos"),
                    Some(&cookie),
                    Some(json!({
                        "s3_key": key,
                        "url": format!("https://cdn.example/{key}"),
                        "caption": format!("p{i}"),
                        "sort_order": i as i64
                    })),
                ),
            )
            .await;
            assert_eq!(status, StatusCode::CREATED);
            photo_ids.push(v["id"].as_i64().unwrap());
        }

        let (status, v) = call(
            &app,
            json_req("GET", &format!("/api/admin/albums/{aid}/photos"), Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(v["photos"].as_array().unwrap().len(), 2);

        // 设封面
        let (status, v) = call(
            &app,
            json_req(
                "POST",
                &format!("/api/admin/albums/{aid}/cover"),
                Some(&cookie),
                Some(json!({ "photo_id": photo_ids[0] })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(v["cover_photo_id"], json!(photo_ids[0]));

        // 改说明
        let (status, v) = call(
            &app,
            json_req(
                "PUT",
                &format!("/api/admin/photos/{}", photo_ids[1]),
                Some(&cookie),
                Some(json!({ "caption": "新说明" })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(v["caption"], json!("新说明"));

        // 相册列表带 photo_count
        let (status, v) = call(
            &app,
            json_req("GET", "/api/admin/albums", Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(v["albums"][0]["photo_count"], json!(2));
    }

    async fn make_commentable_post(app: &Router, cookie: &str) -> (i64, String) {
        let (status, v) = call(
            app,
            json_req(
                "POST",
                "/api/admin/posts",
                Some(cookie),
                Some(json!({ "title": "评论测试", "status": "published", "comments_enabled": true })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
        let id = v["id"].as_i64().unwrap();
        let slug = v["slug"].as_str().unwrap().to_string();
        // 开站点总开关
        let (status, _) = call(
            app,
            json_req(
                "PUT",
                "/api/admin/settings",
                Some(cookie),
                Some(json!({ "comments_default": "1" })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        (id, slug)
    }

    #[tokio::test]
    async fn public_comment_submit_and_moderation() {
        let (state, _dir) = test_state().await;
        let app = build_router(state);
        let cookie = authed_cookie(&app).await;
        let (_pid, slug) = make_commentable_post(&app, &cookie).await;
        let uri = format!("/api/public/posts/{slug}/comments");

        // 提交 → 201，待审时公开列表为空
        let (status, _) = call(
            &app,
            json_req(
                "POST",
                &uri,
                None,
                Some(json!({ "author_name": "访客", "content": "写得好" })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
        let (status, v) = call(&app, json_req("GET", &uri, None, None)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(v["comments"].as_array().unwrap().len(), 0);

        // 后台审核队列 → 通过
        let (status, v) = call(
            &app,
            json_req("GET", "/api/admin/comments?status=pending", Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let cid = v["comments"][0]["id"].as_i64().unwrap();
        assert_eq!(v["comments"][0]["post_title"], json!("评论测试"));
        // 邮箱不出现在审核列表 JSON
        assert!(v["comments"][0].get("author_email").is_none());

        let (status, _) = call(
            &app,
            json_req("POST", &format!("/api/admin/comments/{cid}/approve"), Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);

        // 公开列表出现，且只有公开字段
        let (status, v) = call(&app, json_req("GET", &uri, None, None)).await;
        assert_eq!(status, StatusCode::OK);
        let list = v["comments"].as_array().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["author_name"], json!("访客"));
        assert!(list[0].get("author_email").is_none());

        // 批量拒绝
        let (status, _) = call(
            &app,
            json_req(
                "POST",
                "/api/admin/comments/batch",
                Some(&cookie),
                Some(json!({ "ids": [cid], "action": "reject" })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let (status, v) = call(&app, json_req("GET", &uri, None, None)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(v["comments"].as_array().unwrap().len(), 0);
    }

    #[tokio::test]
    async fn public_comment_validation_and_limits() {
        let (state, _dir) = test_state().await;
        let app = build_router(state);
        let cookie = authed_cookie(&app).await;
        let (_pid, slug) = make_commentable_post(&app, &cookie).await;
        let uri = format!("/api/public/posts/{slug}/comments");
        let submit = |content: &str, ip: [u8; 4]| {
            let req = with_ip(
                axum::http::Request::builder()
                    .uri(&uri)
                    .method("POST")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        json!({ "author_name": "n", "content": content }).to_string(),
                    ))
                    .unwrap(),
                ip,
            );
            let app = &app;
            async move {
                let resp = app.clone().oneshot(req).await.unwrap();
                resp.status()
            }
        };

        // 超长 → 400
        assert_eq!(submit(&"x".repeat(2001), [10, 0, 0, 1]).await, StatusCode::BAD_REQUEST);
        // 超链 → 400
        assert_eq!(
            submit("a https://1 b https://2 c https://3 d https://4", [10, 0, 0, 2]).await,
            StatusCode::BAD_REQUEST
        );
        // 同一 IP 10 次后 → 429
        for i in 0..10 {
            assert_eq!(
                submit(&format!("ok {i}"), [10, 0, 0, 3]).await,
                StatusCode::CREATED
            );
        }
        assert_eq!(
            submit("one more", [10, 0, 0, 3]).await,
            StatusCode::TOO_MANY_REQUESTS
        );
        // 不存在的 slug → 404
        let (status, _) = call(
            &app,
            json_req("GET", "/api/public/posts/nope/comments", None, None),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn public_comment_disabled_returns_404() {
        let (state, _dir) = test_state().await;
        let app = build_router(state);
        let cookie = authed_cookie(&app).await;
        // comments_default 保持 0（默认）
        let (status, v) = call(
            &app,
            json_req(
                "POST",
                "/api/admin/posts",
                Some(&cookie),
                Some(json!({ "title": "t", "status": "published", "comments_enabled": true })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
        let slug = v["slug"].as_str().unwrap().to_string();
        let uri = format!("/api/public/posts/{slug}/comments");
        let (status, _) = call(&app, json_req("GET", &uri, None, None)).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let (status, _) = call(
            &app,
            json_req("POST", &uri, None, Some(json!({ "author_name": "n", "content": "c" }))),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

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
    async fn build_records_history_and_parses_stats() {
        let dir = tempfile::tempdir().unwrap();
        let script = dir.path().join("publish.sh");
        std::fs::write(
            &script,
            "#!/bin/bash\necho 'building...'\necho 'warning: something'\necho 'PAGES=3'\necho 'WARNINGS=1'\n",
        )
        .unwrap();
        let (state, _tdir) = test_state_with_script(script).await;
        let app = build_router(state);
        let cookie = authed_cookie(&app).await;

        let (status, v) = call(
            &app,
            json_req("POST", "/api/admin/build", Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(v["ok"], json!(true));
        assert_eq!(v["pages"], json!(3));
        assert_eq!(v["warnings"], json!(1));
        assert!(v["duration_ms"].as_i64().unwrap() >= 0);
        assert!(v["log"].as_str().unwrap().contains("PAGES=3"));

        let (status, v) = call(
            &app,
            json_req("GET", "/api/admin/builds", Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(v["builds"].as_array().unwrap().len(), 1);
        assert_eq!(v["builds"][0]["pages"], json!(3));
        assert!(v["last"].is_object());

        // 再跑一次 → 历史 2 条
        let (status, _) = call(
            &app,
            json_req("POST", "/api/admin/build", Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let (status, v) = call(
            &app,
            json_req("GET", "/api/admin/builds", Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(v["builds"].as_array().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn build_failing_script_records_ok_false() {
        let dir = tempfile::tempdir().unwrap();
        let script = dir.path().join("publish.sh");
        std::fs::write(&script, "#!/bin/bash\necho boom >&2\nexit 3\n").unwrap();
        let (state, _tdir) = test_state_with_script(script).await;
        let app = build_router(state);
        let cookie = authed_cookie(&app).await;

        let (status, v) = call(
            &app,
            json_req("POST", "/api/admin/build", Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(v["ok"], json!(false));
        assert!(v["pages"].is_null());
        assert!(v["log"].as_str().unwrap().contains("boom"));
    }

    #[tokio::test]
    async fn build_missing_script_is_500() {
        let (state, _dir) = test_state().await; // /nonexistent/publish.sh
        let app = build_router(state);
        let cookie = authed_cookie(&app).await;
        let (status, _) = call(
            &app,
            json_req("POST", "/api/admin/build", Some(&cookie), None),
        )
        .await;
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    }

    #[test]
    fn parse_build_stats_cases() {
        assert_eq!(
            parse_build_stats("x\nPAGES=12\nWARNINGS=3\n"),
            (Some(12), Some(3))
        );
        assert_eq!(parse_build_stats("no stats"), (None, None));
        assert_eq!(
            parse_build_stats("PAGES=abc\nWARNINGS=2"),
            (None, Some(2))
        );
    }
}
