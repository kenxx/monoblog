//! 统一将领域错误映射为 API 状态与 JSON 响应。

use axum::{http::StatusCode, Json};
use monoblog_core::Error;
use serde_json::{json, Value};

pub(crate) fn err(status: StatusCode, msg: impl Into<String>) -> (StatusCode, Json<Value>) {
    (status, Json(json!({ "error": msg.into() })))
}

pub(crate) fn map_core_err(e: Error) -> (StatusCode, Json<Value>) {
    match e {
        Error::PostRevisionConflict => err(
            StatusCode::PRECONDITION_FAILED,
            "article revision does not match",
        ),
        Error::InvalidInput(msg) => err(StatusCode::BAD_REQUEST, msg),
        Error::RateLimited(msg) => err(StatusCode::TOO_MANY_REQUESTS, msg),
        Error::S3NotConfigured(msg) => err(StatusCode::SERVICE_UNAVAILABLE, msg),
        Error::Auth(_) | Error::Db(_) | Error::Migrate(_) => {
            let kind = match e {
                Error::Auth(_) => "authentication",
                Error::Db(_) => "database",
                Error::Migrate(_) => "migration",
                _ => unreachable!("only internal error variants enter this branch"),
            };
            tracing::error!(
                event = "internal_error",
                error_kind = kind,
                "internal API error"
            );
            err(StatusCode::INTERNAL_SERVER_ERROR, "internal error")
        }
    }
}
