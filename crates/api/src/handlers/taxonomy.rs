//! 分类与标签管理接口。

use crate::{
    response::{err, map_core_err},
    state::AppState,
};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::IntoResponse,
    Json,
};
use monoblog_core::{
    categories,
    models::{CategoryPatch, NewCategory, NewTag, TagPatch},
    tags,
};
use serde::Deserialize;
use serde_json::json;

pub(crate) async fn list_categories(State(state): State<AppState>) -> impl IntoResponse {
    match categories::list_categories(&state.db).await {
        Ok(items) => (StatusCode::OK, Json(json!({ "categories": items }))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

pub(crate) async fn create_category(
    State(state): State<AppState>,
    Json(input): Json<NewCategory>,
) -> impl IntoResponse {
    match categories::create_category(&state.db, &input).await {
        Ok(c) => (StatusCode::CREATED, Json(json!(c))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

pub(crate) async fn update_category(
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

pub(crate) async fn delete_category(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> impl IntoResponse {
    match categories::delete_category(&state.db, id).await {
        Ok(true) => (StatusCode::OK, Json(json!({ "ok": true }))).into_response(),
        Ok(false) => err(StatusCode::NOT_FOUND, "category not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

// ---------- 标签 ----------

pub(crate) async fn list_tags(State(state): State<AppState>) -> impl IntoResponse {
    match tags::list_tags(&state.db).await {
        Ok(items) => (StatusCode::OK, Json(json!({ "tags": items }))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

pub(crate) async fn create_tag(
    State(state): State<AppState>,
    Json(input): Json<NewTag>,
) -> impl IntoResponse {
    match tags::create_tag(&state.db, &input).await {
        Ok(t) => (StatusCode::CREATED, Json(json!(t))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

pub(crate) async fn update_tag(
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

pub(crate) async fn delete_tag(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> impl IntoResponse {
    match tags::delete_tag(&state.db, id).await {
        Ok(true) => (StatusCode::OK, Json(json!({ "ok": true }))).into_response(),
        Ok(false) => err(StatusCode::NOT_FOUND, "tag not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

#[derive(Deserialize)]
pub(crate) struct MergeTagsInput {
    from_id: i64,
    to_id: i64,
}

pub(crate) async fn merge_tags(
    State(state): State<AppState>,
    Json(input): Json<MergeTagsInput>,
) -> impl IntoResponse {
    match tags::merge_tags(&state.db, input.from_id, input.to_id).await {
        Ok(()) => (StatusCode::OK, Json(json!({ "ok": true }))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

// ---------- 图床（S3 直传签名 + 登记） ----------
