//! S3 上传签名与媒体登记接口。

use crate::{
    local_media,
    response::{err, map_core_err},
    state::AppState,
};
use axum::{extract::State, http::StatusCode, response::IntoResponse, Json};
use monoblog_core::{media, models::NewMedia, s3, slug, storage};
use serde::Deserialize;
use serde_json::json;

#[derive(Deserialize)]
pub(crate) struct SignInput {
    filename: String,
    content_type: Option<String>,
    /// image | file（默认 image）
    kind: Option<String>,
    /// 给出则 key 走 album/<slug>/ 前缀（相册照片）；缺省走 media/YYYY/MM/
    album_slug: Option<String>,
}

pub(crate) async fn media_sign(
    State(state): State<AppState>,
    Json(input): Json<SignInput>,
) -> impl IntoResponse {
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
    let cfg = match storage::upload_config(&state.db).await {
        Ok(c) => c,
        Err(e) => return map_core_err(e).into_response(),
    };
    let p = match cfg {
        Some(cfg) => match s3::presign_put(&cfg, &key, &content_type) {
            Ok(p) => p,
            Err(e) => return map_core_err(e).into_response(),
        },
        None => local_media::sign(&key),
    };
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

pub(crate) async fn media_complete(
    State(state): State<AppState>,
    Json(input): Json<NewMedia>,
) -> impl IntoResponse {
    match media::register_media(&state.db, &input).await {
        Ok(m) => (StatusCode::CREATED, Json(json!(m))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}
