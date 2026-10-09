//! 登录后预览与保存操作共用的 slug 规则，避免前端维护另一份拼音算法。

use crate::response::err;
use axum::{http::StatusCode, response::IntoResponse, Json};
use monoblog_core::slug::slugify;
use serde::Deserialize;
use serde_json::json;

pub(crate) const MAX_PREVIEW_BODY_BYTES: usize = 8 * 1024;
const MAX_PREVIEW_CHARS: usize = 1000;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SlugInput {
    text: String,
}

pub(crate) async fn preview(Json(input): Json<SlugInput>) -> impl IntoResponse {
    let text = input.text.trim();
    if text.is_empty() || text.chars().take(MAX_PREVIEW_CHARS + 1).count() > MAX_PREVIEW_CHARS {
        return err(StatusCode::BAD_REQUEST, "text must be 1-1000 characters").into_response();
    }
    (
        StatusCode::OK,
        Json(json!({ "slug": slugify(text, "post") })),
    )
        .into_response()
}
