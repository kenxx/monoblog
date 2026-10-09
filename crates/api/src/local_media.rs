//! 默认本地文件存储：沿用 sign → PUT → complete，公开目录与私有 data 隔离。

use crate::{response::err, state::AppState};
use axum::{
    body::Bytes,
    extract::{Path, Request, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    Router,
};
use monoblog_core::s3::PresignedPut;
use std::path::{Path as FsPath, PathBuf};
use tower_http::services::ServeDir;

pub(crate) const MAX_UPLOAD_BYTES: usize = 50 * 1024 * 1024;

pub(crate) fn sign(key: &str) -> PresignedPut {
    PresignedPut {
        upload_url: format!("/api/admin/media/local/{key}"),
        key: key.to_owned(),
        public_url: format!("/uploads/{key}"),
        // 本地 URL 使用管理员会话认证，不是有时间限制的 S3 预签名。
        expires_in: 0,
    }
}

fn valid_key(key: &str) -> bool {
    key.len() <= 1024
        && key
            .split('/')
            .next()
            .is_some_and(|part| matches!(part, "media" | "album"))
        && key.contains('/')
        && key.split('/').all(|part| {
            !part.is_empty()
                && !part.starts_with('.')
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
        })
}

async fn store(root: &FsPath, key: &str, bytes: &[u8]) -> Result<(), (StatusCode, &'static str)> {
    if !valid_key(key) {
        return Err((StatusCode::BAD_REQUEST, "invalid upload key"));
    }
    let destination = root.join(key);
    tokio::fs::create_dir_all(root).await.map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "could not create upload directory",
        )
    })?;
    let canonical_root = tokio::fs::canonicalize(root).await.map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "upload directory unavailable",
        )
    })?;
    let mut canonical_parent = canonical_root.clone();
    let parts: Vec<_> = key.split('/').collect();
    // 逐级拒绝软链，在创建更深目录前检查，不能借软链向 uploads 之外写入。
    for part in &parts[..parts.len() - 1] {
        canonical_parent.push(part);
        if let Err(error) = tokio::fs::create_dir(&canonical_parent).await {
            if error.kind() != std::io::ErrorKind::AlreadyExists {
                return Err((
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "could not create upload directory",
                ));
            }
        }
        let metadata = tokio::fs::symlink_metadata(&canonical_parent)
            .await
            .map_err(|_| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "upload directory unavailable",
                )
            })?;
        if metadata.file_type().is_symlink() || !metadata.is_dir() {
            return Err((
                StatusCode::BAD_REQUEST,
                "upload path must stay inside the data directory",
            ));
        }
    }
    // 暂存目录在公开 uploads 之外，同一文件系统不覆盖提交，避免暴露半个文件。
    let staging = canonical_root
        .parent()
        .ok_or((
            StatusCode::INTERNAL_SERVER_ERROR,
            "upload directory unavailable",
        ))?
        .join(".pending-uploads");
    tokio::fs::create_dir_all(&staging).await.map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "could not prepare upload",
        )
    })?;
    let pending = tempfile::Builder::new()
        .prefix(".upload-")
        .tempfile_in(staging)
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "could not prepare upload",
            )
        })?;
    tokio::fs::write(pending.path(), bytes)
        .await
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "could not save upload"))?;
    let filename = destination
        .file_name()
        .ok_or((StatusCode::BAD_REQUEST, "invalid upload key"))?;
    pending
        .persist_noclobber(canonical_parent.join(filename))
        .map_err(|error| {
            if error.error.kind() == std::io::ErrorKind::AlreadyExists {
                (StatusCode::CONFLICT, "uploaded file already exists")
            } else {
                (StatusCode::INTERNAL_SERVER_ERROR, "could not commit upload")
            }
        })?;
    Ok(())
}

pub(crate) async fn upload(
    State(state): State<AppState>,
    Path(key): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if !valid_key(&key) {
        return err(StatusCode::BAD_REQUEST, "invalid upload key").into_response();
    }
    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok());
    if content_type.is_some_and(|value| value.len() > 255 || value.chars().any(char::is_control)) {
        return err(StatusCode::BAD_REQUEST, "invalid content type").into_response();
    }
    match store(&state.media_root, &key, &body).await {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err((status, message)) => err(status, message).into_response(),
    }
}

async fn public_headers(State(root): State<PathBuf>, req: Request, next: Next) -> Response {
    // 生成的 key 只有安全 ASCII，无需百分号编码；拒绝其他路径及已有软链。
    let key = req.uri().path().trim_start_matches('/');
    if !valid_key(key) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let mut path = root;
    for part in key.split('/') {
        path.push(part);
        match tokio::fs::symlink_metadata(&path).await {
            Ok(metadata) if !metadata.file_type().is_symlink() => {}
            _ => return StatusCode::NOT_FOUND.into_response(),
        }
    }
    let extension = FsPath::new(req.uri().path())
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let mut response = next.run(req).await;
    response.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    response.headers_mut().insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("sandbox; default-src 'none'; style-src 'unsafe-inline'"),
    );
    if response.status().is_success() {
        // APNG 使用 PNG 的安全浏览器解码路径，不能被未知后缀回退为附件。
        if extension == "apng" {
            response
                .headers_mut()
                .insert(header::CONTENT_TYPE, HeaderValue::from_static("image/png"));
        }
        response.headers_mut().insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=31536000, immutable"),
        );
        if !matches!(
            extension.as_str(),
            "png"
                | "apng"
                | "jpg"
                | "jpeg"
                | "gif"
                | "webp"
                | "avif"
                | "ico"
                | "svg"
                | "mp4"
                | "webm"
                | "mov"
        ) {
            response.headers_mut().insert(
                header::CONTENT_DISPOSITION,
                HeaderValue::from_static("attachment"),
            );
        }
    }
    response
}

pub(crate) fn service(root: PathBuf) -> Router {
    Router::new()
        .fallback_service(ServeDir::new(&root).append_index_html_on_directories(false))
        .layer(middleware::from_fn_with_state(root, public_headers))
}

#[cfg(test)]
mod tests;
