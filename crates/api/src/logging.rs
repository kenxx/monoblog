//! API 日志装配与不含输入数据的访问记录。文件日志位于显式指定的私有目录。

use anyhow::Context;
use axum::{
    extract::{MatchedPath, Request},
    middleware::Next,
    response::Response,
};
use std::{io::IsTerminal, path::PathBuf, time::Instant};
use tracing::Instrument;
use tracing_appender::{non_blocking::WorkerGuard, rolling::RollingFileAppender};
use tracing_subscriber::{
    filter::{filter_fn, EnvFilter},
    fmt,
    prelude::*,
};

mod writer;

#[derive(Clone)]
pub(crate) struct RequestId(pub(crate) String);

impl RequestId {
    pub(crate) fn new() -> Self {
        Self(format!("{:016x}", rand::random::<u64>()))
    }
}

fn filter(value: &str) -> anyhow::Result<EnvFilter> {
    EnvFilter::builder()
        .with_regex(false)
        .parse(value)
        .context("invalid RUST_LOG filter")
}

fn no_private_sql(metadata: &tracing::Metadata<'_>) -> bool {
    // A separate global filter cannot be overridden by RUST_LOG span directives.
    !metadata.target().starts_with("sqlx::query") && !metadata.target().starts_with("sqlx::explain")
}

pub(crate) fn init() -> anyhow::Result<Option<WorkerGuard>> {
    let level = std::env::var("RUST_LOG").unwrap_or_else(|_| "info".to_string());
    let filter = filter(&level)?;
    let directory = std::env::var_os("LOG_DIR")
        .filter(|path| !path.is_empty())
        .map(PathBuf::from);
    let (file_layer, guard) = if let Some(directory) = directory.as_ref() {
        let appender = file_appender(directory)?;
        let (writer, guard) = tracing_appender::non_blocking::NonBlockingBuilder::default()
            .lossy(false)
            .finish(writer::FileWriter::new(appender));
        (
            Some(fmt::layer().json().with_ansi(false).with_writer(writer)),
            Some(guard),
        )
    } else {
        (None, None)
    };
    tracing_subscriber::registry()
        .with(filter_fn(no_private_sql))
        .with(filter)
        .with(
            fmt::layer()
                .with_ansi(std::io::stderr().is_terminal())
                .with_writer(std::io::stderr),
        )
        .with(file_layer)
        .try_init()
        .map_err(|error| anyhow::anyhow!("failed to initialize API logging: {error}"))?;
    tracing::info!(event = "logging_ready", log_dir = ?directory, "API logging initialized");
    Ok(guard)
}

fn file_appender(directory: &std::path::Path) -> anyhow::Result<RollingFileAppender> {
    RollingFileAppender::builder()
        .rotation(tracing_appender::rolling::Rotation::DAILY)
        .filename_prefix("monoblog-api")
        .filename_suffix("jsonl")
        .max_log_files(14)
        .build(directory)
        .context("failed to initialize daily logs in LOG_DIR")
}

pub(crate) async fn request(mut request: Request, next: Next) -> Response {
    let request_id = RequestId::new();
    let method = request.method().clone();
    // Route templates give useful context without URLs, search queries, slugs or headers.
    let route = request
        .extensions()
        .get::<MatchedPath>()
        .map(|path| path.as_str().to_string())
        .unwrap_or_else(|| "unmatched".into());
    request.extensions_mut().insert(request_id.clone());
    let started = Instant::now();
    let response = next
        .run(request)
        .instrument(tracing::info_span!("http_request", request_id = %request_id.0))
        .await;
    let elapsed_ms = started.elapsed().as_millis().min(u128::from(u64::MAX)) as u64;
    let status = response.status().as_u16();
    if status >= 500 {
        tracing::error!(target: "monoblog_http", event = "http_response", request_id = %request_id.0,
            %method, %route, status, elapsed_ms, "HTTP request failed");
    } else if status >= 400 {
        tracing::warn!(target: "monoblog_http", event = "http_response", request_id = %request_id.0,
            %method, %route, status, elapsed_ms, "HTTP request rejected");
    } else {
        tracing::info!(target: "monoblog_http", event = "http_response", request_id = %request_id.0,
            %method, %route, status, elapsed_ms, "HTTP response headers ready");
    }
    response
}

#[cfg(test)]
mod tests;
