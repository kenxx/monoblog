//! AI 运行器的协议、输入限制与有限子进程生命周期。

pub(crate) mod observation;
pub(crate) mod process;
pub(crate) mod protocol;
mod telemetry;

use crate::response::err;
use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
};

pub(crate) const MAX_BODY_BYTES: usize = 1024 * 1024;
pub(crate) const MAX_CONCURRENT: usize = 2;
const SAFE_ERROR: &str = "AI 服务暂时不可用，请检查模型配置后重试。";

#[derive(Debug)]
pub(crate) struct AiError {
    status: StatusCode,
    message: &'static str,
    kind: &'static str,
}

impl AiError {
    pub(crate) fn unavailable() -> Self {
        Self {
            status: StatusCode::SERVICE_UNAVAILABLE,
            message: "AI 运行器不可用，请先构建 AI worker 并检查 Node.js 配置。",
            kind: "runtime_unavailable",
        }
    }

    pub(crate) fn failed() -> Self {
        Self::failed_kind("output_validation")
    }

    pub(crate) fn failed_kind(kind: &'static str) -> Self {
        Self {
            status: StatusCode::BAD_GATEWAY,
            message: SAFE_ERROR,
            kind,
        }
    }

    pub(crate) fn timeout() -> Self {
        Self {
            status: StatusCode::GATEWAY_TIMEOUT,
            message: "AI 请求超时，请重试。",
            kind: "timeout",
        }
    }
}

impl IntoResponse for AiError {
    fn into_response(self) -> Response {
        err(self.status, self.message).into_response()
    }
}
