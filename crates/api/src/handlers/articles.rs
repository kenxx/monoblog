//! 文章与导航页管理接口。

use crate::{
    response::{err, map_core_err},
    state::AppState,
};
use axum::{
    extract::{Path, Query, State},
    http::{header::IF_MATCH, HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use monoblog_core::{
    models::{NewPost, PostDetail, PostPatch, PostStatus},
    posts,
};
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
pub(crate) struct ListParams {
    status: Option<String>,
    q: Option<String>,
    limit: Option<i64>,
    offset: Option<i64>,
}

pub(crate) async fn list_posts(
    State(state): State<AppState>,
    Query(p): Query<ListParams>,
) -> impl IntoResponse {
    let limit = p.limit.unwrap_or(20);
    let offset = p.offset.unwrap_or(0);
    match posts::list_posts(
        &state.db,
        p.status.as_deref(),
        p.q.as_deref(),
        limit,
        offset,
    )
    .await
    {
        Ok((items, total)) => (
            StatusCode::OK,
            Json(json!({ "posts": items, "total": total })),
        )
            .into_response(),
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

pub(crate) async fn create_post(
    State(state): State<AppState>,
    Json(input): Json<NewPost>,
) -> impl IntoResponse {
    match posts::create_post_detail(&state.db, &input).await {
        Ok(detail) => (StatusCode::CREATED, Json(json!(detail))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

pub(crate) async fn get_post(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> impl IntoResponse {
    match post_detail_or_404(&state, id).await {
        Ok(d) => (StatusCode::OK, Json(json!(d))).into_response(),
        Err(e) => e.into_response(),
    }
}

fn expected_revision(headers: &HeaderMap) -> Result<i64, (StatusCode, Json<Value>)> {
    let header = headers.get(IF_MATCH).ok_or_else(|| {
        err(
            StatusCode::PRECONDITION_REQUIRED,
            "article revision required; reload the editor",
        )
    })?;
    let value = header
        .to_str()
        .ok()
        .and_then(|s| s.strip_prefix('"'))
        .and_then(|s| s.strip_suffix('"'))
        .and_then(|s| s.parse::<i64>().ok())
        .filter(|value| *value > 0);
    value.ok_or_else(|| err(StatusCode::BAD_REQUEST, "invalid article revision"))
}

fn mutation_result(
    result: Result<Option<PostDetail>, monoblog_core::Error>,
) -> axum::response::Response {
    match result {
        Ok(Some(detail)) => (StatusCode::OK, Json(json!(detail))).into_response(),
        Ok(None) => err(StatusCode::NOT_FOUND, "post not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

pub(crate) async fn update_post(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    headers: HeaderMap,
    Json(patch): Json<PostPatch>,
) -> impl IntoResponse {
    let revision = match expected_revision(&headers) {
        Ok(revision) => revision,
        Err(e) => return e.into_response(),
    };
    mutation_result(posts::update_post_if_current(&state.db, id, revision, &patch).await)
}

pub(crate) async fn delete_post(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let revision = match expected_revision(&headers) {
        Ok(revision) => revision,
        Err(e) => return e.into_response(),
    };
    match posts::delete_post_if_current(&state.db, id, revision).await {
        Ok(true) => (StatusCode::OK, Json(json!({ "ok": true }))).into_response(),
        Ok(false) => err(StatusCode::NOT_FOUND, "post not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

async fn set_post_status(
    state: &AppState,
    id: i64,
    headers: HeaderMap,
    status: PostStatus,
) -> axum::response::Response {
    let revision = match expected_revision(&headers) {
        Ok(revision) => revision,
        Err(e) => return e.into_response(),
    };
    mutation_result(posts::set_status_if_current(&state.db, id, revision, status).await)
}

pub(crate) async fn publish_post(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    headers: HeaderMap,
) -> impl IntoResponse {
    set_post_status(&state, id, headers, PostStatus::Published).await
}

pub(crate) async fn unpublish_post(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    headers: HeaderMap,
) -> impl IntoResponse {
    set_post_status(&state, id, headers, PostStatus::Draft).await
}

/// 自定义导航页列表（is_page = 1，含草稿）。
pub(crate) async fn list_pages(State(state): State<AppState>) -> impl IntoResponse {
    match posts::list_pages(&state.db, false).await {
        Ok(pages) => (StatusCode::OK, Json(json!({ "pages": pages }))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct PageOrder {
    ids: Vec<i64>,
}

pub(crate) async fn reorder_pages(
    State(state): State<AppState>,
    Json(input): Json<PageOrder>,
) -> impl IntoResponse {
    match posts::reorder_pages(&state.db, &input.ids).await {
        Ok(pages) => (StatusCode::OK, Json(json!({ "pages": pages }))).into_response(),
        Err(error) => map_core_err(error).into_response(),
    }
}
