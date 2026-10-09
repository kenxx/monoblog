//! 本机媒体转换：原件不持久化，仅返回受限、可上传的浏览器派生件。

use axum::{
    body::Bytes,
    extract::Path,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::Serialize;
use std::{path::PathBuf, time::Duration};
use tokio::sync::Semaphore;

mod image;
mod multipart;
mod process;
mod video;

#[cfg(test)]
mod runtime_tests;
#[cfg(test)]
mod tests;

static CONVERSIONS: Semaphore = Semaphore::const_new(2);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Debug)]
struct PrepareError {
    status: StatusCode,
    message: String,
}

impl PrepareError {
    fn invalid(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::UNPROCESSABLE_ENTITY,
            message: message.into(),
        }
    }

    fn io(error: std::io::Error) -> Self {
        tracing::error!(event = "media_prepare_io_error", error_kind = ?error.kind(), "media preparation IO failed");
        Self {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            message: "failed to prepare media".into(),
        }
    }
}

impl IntoResponse for PrepareError {
    fn into_response(self) -> Response {
        crate::response::err(self.status, self.message).into_response()
    }
}

#[derive(Default, Serialize)]
struct Metadata {
    #[serde(skip_serializing_if = "Option::is_none")]
    duration_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    format: Option<String>,
}

struct Prepared {
    metadata: Metadata,
    large: Vec<u8>,
    thumb: Vec<u8>,
    video: Option<Vec<u8>>,
}

struct Tools {
    magick: PathBuf,
    ffmpeg: PathBuf,
    ffprobe: PathBuf,
}

impl Tools {
    fn from_env() -> Self {
        fn program(variable: &str, fallback: &str) -> PathBuf {
            std::env::var_os(variable)
                .filter(|value| !value.is_empty())
                .map(PathBuf::from)
                .unwrap_or_else(|| fallback.into())
        }
        Self {
            magick: program("MAGICK_BIN", "magick"),
            ffmpeg: program("FFMPEG_BIN", "ffmpeg"),
            ffprobe: program("FFPROBE_BIN", "ffprobe"),
        }
    }
}

async fn read_derived(path: &std::path::Path) -> Result<Vec<u8>, PrepareError> {
    let size = tokio::fs::metadata(path)
        .await
        .map_err(PrepareError::io)?
        .len();
    if size == 0 || size > crate::local_media::MAX_UPLOAD_BYTES as u64 {
        return Err(PrepareError::invalid(
            "derived media is empty or exceeds the 50 MiB upload limit",
        ));
    }
    tokio::fs::read(path).await.map_err(PrepareError::io)
}

async fn convert(kind: &str, input: Bytes, tools: &Tools) -> Result<Prepared, PrepareError> {
    let dir = tempfile::Builder::new()
        .prefix("monoblog-prepare-")
        .tempdir()
        .map_err(PrepareError::io)?;
    let path = dir.path().join("input.bin");
    tokio::fs::write(&path, input)
        .await
        .map_err(PrepareError::io)?;
    image::install_policy(dir.path()).await?;
    let metadata = match kind {
        "image" => image::convert(&path, dir.path(), tools).await?,
        "video" => video::convert(&path, dir.path(), tools).await?,
        _ => unreachable!("handler validates the media kind before conversion"),
    };
    Ok(Prepared {
        metadata,
        large: read_derived(&dir.path().join("large.webp")).await?,
        thumb: read_derived(&dir.path().join("thumb.webp")).await?,
        video: if kind == "video" {
            Some(read_derived(&dir.path().join("video.mp4")).await?)
        } else {
            None
        },
    })
}

pub(crate) async fn prepare(Path(kind): Path<String>, input: Bytes) -> Response {
    if !matches!(kind.as_str(), "image" | "video") {
        return crate::response::err(StatusCode::BAD_REQUEST, "kind must be image or video")
            .into_response();
    }
    if input.is_empty() {
        return PrepareError::invalid("media file is empty").into_response();
    }
    let Ok(_permit) = CONVERSIONS.try_acquire() else {
        return crate::response::err(
            StatusCode::TOO_MANY_REQUESTS,
            "media processor is busy; try again shortly",
        )
        .into_response();
    };
    match tokio::time::timeout(REQUEST_TIMEOUT, convert(&kind, input, &Tools::from_env())).await {
        Ok(Ok(prepared)) => multipart::response(prepared),
        Ok(Err(error)) => error.into_response(),
        Err(_) => crate::response::err(StatusCode::GATEWAY_TIMEOUT, "media preparation timed out")
            .into_response(),
    }
}
