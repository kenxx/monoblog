//! 站点发布互斥、构建指标响应与历史记录。

use super::{
    process::{publish_database_url, recover_if_pending, run_publisher, JOURNAL},
    stats::{parse_build_stats, parse_incremental_stats, tail_chars, IncrementalBuildStats},
    status::{active_release, failure_stage},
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
    let Ok(build_guard) = state.build_lock.clone().try_lock_owned() else {
        return err(StatusCode::CONFLICT, "a build is already running").into_response();
    };
    // 写入历史不依赖浏览器保持连接。锁随发布任务释放。
    match tokio::spawn(async move {
        let _build_guard = build_guard;
        run_build(state).await
    })
    .await
    {
        Ok(response) => response,
        Err(error) => {
            tracing::error!(%error, "publication task did not complete");
            err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "publication task interrupted",
            )
            .into_response()
        }
    }
}

async fn run_build(state: AppState) -> axum::response::Response {
    let started_at = monoblog_core::utc_now_iso();
    let t0 = Instant::now();
    let outcome = match publish_database_url(&state.db) {
        Ok(database_url) => {
            run_publisher(
                &state.publisher,
                BUILD_TIMEOUT,
                Some(&database_url),
                Some(&state.web_dir),
            )
            .await
        }
        Err(error) => Err(error),
    };
    if let Err(error) = recover_if_pending(&state.publisher, &state.web_dir).await {
        tracing::error!(%error, "local publication reconciliation remains pending");
    }
    let duration_ms = t0.elapsed().as_millis() as i64;
    let launch_failed = outcome
        .as_ref()
        .is_err_and(|error| !error.starts_with("build timed out"));
    let (ok, pages, warnings, incremental, exit_code, stage, log) = match outcome {
        Err(e) => (
            false,
            None,
            None,
            IncrementalBuildStats::default(),
            None,
            Some(if e.starts_with("build timed out") {
                "timeout"
            } else {
                "prepare"
            }),
            e,
        ),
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
                (!output.status.success()).then(|| failure_stage(&stderr)),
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
        "failure_stage": stage,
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

    if launch_failed {
        return err(StatusCode::INTERNAL_SERVER_ERROR, log).into_response();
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
            "failure_stage": stage,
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
    let active = active_release(&state.web_dir).await;
    let pending = match active
        .as_ref()
        .and_then(|release| release.publication_revision.as_ref())
    {
        Some(live) => match current_revision(&state.db).await {
            Ok(saved) => Some(live != &saved),
            Err(error) => {
                tracing::warn!(%error, "could not compare current site content");
                None
            }
        },
        None => None,
    };
    let building = state.build_lock.try_lock().is_err();
    let reconciliation_pending = tokio::fs::try_exists(state.web_dir.join(JOURNAL))
        .await
        .unwrap_or(true);
    (
        StatusCode::OK,
        Json(json!({
            "builds": history,
            "last": last,
            "active_release": active,
            "content_pending": pending,
            "building": building,
            "reconciliation_pending": reconciliation_pending,
        })),
    )
        .into_response()
}

async fn current_revision(pool: &sqlx::SqlitePool) -> Result<String, sqlx::Error> {
    let mut conn = pool.acquire().await?;
    monoblog_core::publication::revision(&mut conn).await
}
