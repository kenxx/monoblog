//! 后台存储配置接口；响应仅使用 core 的公开视图，不序列化已保存凭证。

use crate::{response::map_core_err, state::AppState};
use axum::{extract::State, http::StatusCode, response::IntoResponse, Json};
use monoblog_core::storage::{self, S3SettingsInput};

pub(crate) async fn get_storage(State(state): State<AppState>) -> impl IntoResponse {
    match storage::get(&state.db).await {
        Ok(view) => (StatusCode::OK, Json(view)).into_response(),
        Err(error) => map_core_err(error).into_response(),
    }
}

pub(crate) async fn put_storage(
    State(state): State<AppState>,
    Json(input): Json<S3SettingsInput>,
) -> impl IntoResponse {
    match storage::save(&state.db, &input).await {
        Ok(view) => (StatusCode::OK, Json(view)).into_response(),
        Err(error) => map_core_err(error).into_response(),
    }
}
