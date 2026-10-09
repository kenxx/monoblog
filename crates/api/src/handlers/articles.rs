//! 文章与导航页管理接口。

use crate::{
    response::{err, map_core_err},
    state::AppState,
};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::IntoResponse,
    Json,
};
use monoblog_core::{
    models::{NewPost, PostDetail, PostPatch},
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
    let post = match posts::create_post(&state.db, &input).await {
        Ok(p) => p,
        Err(e) => return map_core_err(e).into_response(),
    };
    match post_detail_or_404(&state, post.id).await {
        Ok(d) => (StatusCode::CREATED, Json(json!(d))).into_response(),
        Err(e) => e.into_response(),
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

pub(crate) async fn update_post(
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

pub(crate) async fn delete_post(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> impl IntoResponse {
    match posts::delete_post(&state.db, id).await {
        Ok(true) => (StatusCode::OK, Json(json!({ "ok": true }))).into_response(),
        Ok(false) => err(StatusCode::NOT_FOUND, "post not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

pub(crate) async fn publish_post(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> impl IntoResponse {
    match posts::publish_post(&state.db, id).await {
        Ok(Some(_)) => match post_detail_or_404(&state, id).await {
            Ok(d) => (StatusCode::OK, Json(json!(d))).into_response(),
            Err(e) => e.into_response(),
        },
        Ok(None) => err(StatusCode::NOT_FOUND, "post not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

pub(crate) async fn unpublish_post(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> impl IntoResponse {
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
