//! 站点发布互斥、构建指标响应与历史记录。

use super::{
    process::{publish_database_url, run_publisher},
    stats::{parse_build_stats, parse_incremental_stats, tail_chars, IncrementalBuildStats},
};
use crate::{
    handlers::settings::save_settings,
    response::{err, map_core_err},
    state::AppState,
};
use axum::{extract::State, http::StatusCode, response::IntoResponse, Json};
use monoblog_core::settings;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

/// 发布超时：10 分钟。
const BUILD_TIMEOUT: Duration = Duration::from_secs(600);
/// 构建记录保留条数。
const BUILD_HISTORY_MAX: usize = 20;

pub(crate) async fn build_site(State(state): State<AppState>) -> impl IntoResponse {
    let Ok(_build_guard) = state.build_lock.try_lock() else {
        return err(StatusCode::CONFLICT, "a build is already running").into_response();
    };
    if !state.publisher.path().is_file() {
        return err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!(
                "publisher not found: {} (set PUBLISH_BIN to override)",
                state.publisher.path().display()
            ),
        )
        .into_response();
    }

    let started_at = monoblog_core::utc_now_iso();
    let t0 = Instant::now();
    let database_url = match publish_database_url(&state.db) {
        Ok(url) => url,
        Err(e) => return err(StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
    };
    let outcome = run_publisher(&state.publisher, BUILD_TIMEOUT, Some(&database_url)).await;
    let duration_ms = t0.elapsed().as_millis() as i64;
    let (ok, pages, warnings, incremental, exit_code, log) = match outcome {
        Err(e) => (false, None, None, IncrementalBuildStats::default(), None, e),
        Ok(output) => {
            let mut log = String::from_utf8_lossy(&output.stdout).into_owned();
            let (pages, warnings) = parse_build_stats(&log);
            let incremental = parse_incremental_stats(&log);
            let stderr = String::from_utf8_lossy(&output.stderr);
            if !stderr.trim().is_empty() {
                log.push_str("\n--- stderr ---\n");
                log.push_str(&stderr);
            }
            (
                output.status.success(),
                pages,
                warnings,
                incremental,
                output.status.code(),
                log,
            )
        }
    };

    // 写构建记录：build:last（最近一次）与 build:history（最多保留 20 条）。
    let record = json!({
        "started_at": started_at,
        "duration_ms": duration_ms,
        "ok": ok,
        "pages": pages,
        "warnings": warnings,
        "rendered": incremental.rendered,
        "reused": incremental.reused,
        "removed": incremental.removed,
        "exit_code": exit_code,
    });
    let record_str = record.to_string();
    let history_str = match settings::get_setting(&state.db, "build:history").await {
        Ok(v) => v,
        Err(e) => return map_core_err(e).into_response(),
    };
    let mut history: Vec<Value> = history_str
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    history.insert(0, record);
    history.truncate(BUILD_HISTORY_MAX);
    let history_str = serde_json::to_string(&history).expect("build records are JSON values");
    if let Err(e) = save_settings(
        &state.db,
        &[
            ("build:last", record_str.as_str()),
            ("build:history", history_str.as_str()),
        ],
    )
    .await
    {
        return map_core_err(e).into_response();
    }

    (
        StatusCode::OK,
        Json(json!({
            "ok": ok,
            "duration_ms": duration_ms,
            "pages": pages,
            "warnings": warnings,
            "rendered": incremental.rendered,
            "reused": incremental.reused,
            "removed": incremental.removed,
            "log": tail_chars(&log, 20000),
        })),
    )
        .into_response()
}

pub(crate) async fn list_builds(State(state): State<AppState>) -> impl IntoResponse {
    let stored = match settings::get_many(&state.db, &["build:last", "build:history"]).await {
        Ok(v) => v,
        Err(e) => return map_core_err(e).into_response(),
    };
    let history: Vec<Value> = stored
        .get("build:history")
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_default();
    let last: Option<Value> = stored
        .get("build:last")
        .and_then(|s| serde_json::from_str(s).ok());
    (
        StatusCode::OK,
        Json(json!({ "builds": history, "last": last })),
    )
        .into_response()
}
