//! 相册、照片及封面管理接口。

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
    albums,
    models::{AlbumPatch, NewAlbum, NewPhoto, PhotoPatch},
};
use serde::Deserialize;
use serde_json::{json, Value};

pub(crate) async fn list_albums(State(state): State<AppState>) -> impl IntoResponse {
    match albums::list_albums(&state.db).await {
        Ok(items) => (StatusCode::OK, Json(json!({ "albums": items }))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

pub(crate) async fn create_album(
    State(state): State<AppState>,
    Json(input): Json<NewAlbum>,
) -> impl IntoResponse {
    match albums::create_album(&state.db, &input).await {
        Ok(a) => (StatusCode::CREATED, Json(json!(a))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

pub(crate) async fn update_album(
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

pub(crate) async fn delete_album(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> impl IntoResponse {
    match albums::delete_album(&state.db, id).await {
        Ok(true) => (StatusCode::OK, Json(json!({ "ok": true }))).into_response(),
        Ok(false) => err(StatusCode::NOT_FOUND, "album not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

pub(crate) async fn list_album_photos(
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

pub(crate) async fn create_album_photo(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(input): Json<NewPhoto>,
) -> impl IntoResponse {
    match albums::create_photo(&state.db, id, &input).await {
        Ok(p) => (StatusCode::CREATED, Json(json!(p))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

pub(crate) async fn update_photo(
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

pub(crate) async fn delete_photo(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> impl IntoResponse {
    match albums::delete_photo(&state.db, id).await {
        Ok(true) => (StatusCode::OK, Json(json!({ "ok": true }))).into_response(),
        Ok(false) => err(StatusCode::NOT_FOUND, "photo not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

#[derive(Deserialize)]
pub(crate) struct CoverInput {
    photo_id: i64,
}

pub(crate) async fn set_album_cover(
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
