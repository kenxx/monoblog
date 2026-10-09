//! 仅管理员可读取的自动文章相册配置与来源文章。

use crate::{response::map_core_err, state::AppState};
use axum::{extract::State, http::StatusCode, response::IntoResponse, Json};
use monoblog_core::article_gallery;

pub(crate) async fn get_article_gallery(State(state): State<AppState>) -> impl IntoResponse {
    match article_gallery::get(&state.db).await {
        Ok(gallery) => (StatusCode::OK, Json(gallery)).into_response(),
        Err(error) => map_core_err(error).into_response(),
    }
}
