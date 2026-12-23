//! 发布历史、增量指标、进程互斥和超时契约。

use super::{authed_cookie, call, json_req, test_state, test_state_with_script};
use crate::publishing::{
    process::{publish_database_url, run_publish_script, Publisher, BUILD_LOG_MAX_BYTES},
    stats::{parse_build_stats, parse_incremental_stats, IncrementalBuildStats},
};
use crate::router::build_router;
use axum::http::StatusCode;
use monoblog_core::db;
use serde_json::json;
use std::time::Duration;

#[tokio::test]
async fn build_records_history_and_parses_stats() {
    let dir = tempfile::tempdir().unwrap();
    let script = dir.path().join("publish.sh");
    std::fs::write(
            &script,
            "#!/bin/bash\necho 'building...'\necho 'warning: something'\necho 'PAGES=3'\necho 'WARNINGS=1'\n",
        )
        .unwrap();
    let (state, _tdir) = test_state_with_script(script).await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;

    let (status, v) = call(
        &app,
        json_req("POST", "/api/admin/build", Some(&cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["ok"], json!(true));
    assert_eq!(v["pages"], json!(3));
    assert_eq!(v["warnings"], json!(1));
    assert!(v["rendered"].is_null());
    assert!(v["reused"].is_null());
    assert!(v["removed"].is_null());
    assert!(v["duration_ms"].as_i64().unwrap() >= 0);
    assert!(v["log"].as_str().unwrap().contains("PAGES=3"));

    let (status, v) = call(
        &app,
        json_req("GET", "/api/admin/builds", Some(&cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["builds"].as_array().unwrap().len(), 1);
    assert_eq!(v["builds"][0]["pages"], json!(3));
    assert!(v["last"].is_object());

    // 再跑一次 → 历史 2 条
    let (status, _) = call(
        &app,
        json_req("POST", "/api/admin/build", Some(&cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, v) = call(
        &app,
        json_req("GET", "/api/admin/builds", Some(&cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["builds"].as_array().unwrap().len(), 2);
}

#[cfg(unix)]
#[tokio::test]
async fn native_publisher_records_only_stdout_metrics() {
    use std::os::unix::fs::PermissionsExt;
    let directory = tempfile::tempdir().unwrap();
    let program = directory.path().join("monoblog-publish");
    std::fs::write(
            &program,
            "#!/bin/sh\nprintf 'PAGES=7\\nWARNINGS=2\\nRENDERED=3\\nREUSED=6\\nREMOVED=1\\n'\nprintf 'PAGES=99\\nWARNINGS=88\\nRENDERED=99\\nREUSED=99\\nREMOVED=99\\n' >&2\n",
        )
        .unwrap();
    std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
    let (mut state, _dir) = test_state_with_script(program.clone()).await;
    state.publisher = Publisher::Native(program);
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;
    let (status, result) = call(
        &app,
        json_req("POST", "/api/admin/build", Some(&cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result["ok"], true);
    assert_eq!(result["pages"], 7);
    assert_eq!(result["warnings"], 2);
    assert_eq!(result["rendered"], 3);
    assert_eq!(result["reused"], 6);
    assert_eq!(result["removed"], 1);
    assert!(result["log"].as_str().unwrap().contains("PAGES=99"));
    let (status, history) = call(
        &app,
        json_req("GET", "/api/admin/builds", Some(&cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    for record in [&history["last"], &history["builds"][0]] {
        assert_eq!(record["rendered"], 3);
        assert_eq!(record["reused"], 6);
        assert_eq!(record["removed"], 1);
    }
}

#[tokio::test]
async fn build_failing_script_records_ok_false() {
    let dir = tempfile::tempdir().unwrap();
    let script = dir.path().join("publish.sh");
    std::fs::write(&script, "#!/bin/bash\necho boom >&2\nexit 3\n").unwrap();
    let (state, _tdir) = test_state_with_script(script).await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;

    let (status, v) = call(
        &app,
        json_req("POST", "/api/admin/build", Some(&cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["ok"], json!(false));
    assert!(v["pages"].is_null());
    assert!(v["log"].as_str().unwrap().contains("boom"));
    assert_eq!(v["failure_stage"], "publisher");
    let (_, refreshed) = call(
        &app,
        json_req("GET", "/api/admin/builds", Some(&cookie), None),
    )
    .await;
    assert_eq!(refreshed["last"]["failure_stage"], "publisher");
    assert_eq!(refreshed["last"]["ok"], false);
}

#[tokio::test]
async fn disconnected_client_does_not_lose_failed_publish_history() {
    let dir = tempfile::tempdir().unwrap();
    let script = dir.path().join("publish.sh");
    let signal = dir.path().join("ready");
    std::fs::write(
        &script,
        format!(
            "#!/bin/bash\ntouch '{}'; sleep 1; echo PUBLICATION_STAGE=render >&2; exit 3\n",
            signal.display()
        ),
    )
    .unwrap();
    let (state, _dir) = test_state_with_script(script).await;
    let app = build_router(state.clone());
    let cookie = authed_cookie(&app).await;
    let request_app = app.clone();
    let request_cookie = cookie.clone();
    let request = tokio::spawn(async move {
        call(
            &request_app,
            json_req("POST", "/api/admin/build", Some(&request_cookie), None),
        )
        .await
    });
    tokio::time::timeout(Duration::from_secs(5), async {
        while !signal.is_file() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        request.abort();
        let _ = request.await;
        let _complete = state.build_lock.lock().await;
    })
    .await
    .unwrap();

    let (_, refreshed) = call(
        &app,
        json_req("GET", "/api/admin/builds", Some(&cookie), None),
    )
    .await;
    assert_eq!(refreshed["last"]["failure_stage"], "render");
    assert_eq!(refreshed["last"]["ok"], false);
}

#[tokio::test]
async fn build_missing_script_is_500() {
    let (state, _dir) = test_state().await; // /nonexistent/publish.sh
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;
    let (status, _) = call(
        &app,
        json_req("POST", "/api/admin/build", Some(&cookie), None),
    )
    .await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
}

#[tokio::test]
async fn concurrent_build_is_rejected() {
    let (state, _dir) = test_state().await;
    let app = build_router(state.clone());
    let cookie = authed_cookie(&app).await;
    let _running_build = state.build_lock.lock().await;
    assert_eq!(
        call(
            &app,
            json_req("POST", "/api/admin/build", Some(&cookie), None)
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
}

#[tokio::test]
async fn relative_script_path_and_bounded_output() {
    let cwd = std::env::current_dir().unwrap();
    let dir = tempfile::tempdir_in(&cwd).unwrap();
    let scripts = dir.path().join("scripts");
    std::fs::create_dir(&scripts).unwrap();
    let script = scripts.join("publish.sh");
    std::fs::write(&script, "head -c 131072 /dev/zero\necho PAGES=4\n").unwrap();
    let output = run_publish_script(
        script.strip_prefix(cwd).unwrap(),
        Duration::from_secs(5),
        None,
    )
    .await
    .unwrap();
    assert!(output.status.success());
    assert_eq!(output.stdout.len(), BUILD_LOG_MAX_BYTES);
    assert!(String::from_utf8_lossy(&output.stdout).ends_with("PAGES=4\n"));
}

#[tokio::test]
async fn publication_uses_the_api_database_after_changing_directory() {
    let cwd = std::env::current_dir().unwrap();
    let dir = tempfile::tempdir_in(&cwd).unwrap();
    let database_path = dir.path().join("content.db");
    let relative = database_path.strip_prefix(&cwd).unwrap();
    let pool = db::connect(&format!("sqlite:{}", relative.display()))
        .await
        .unwrap();
    let url = publish_database_url(&pool).unwrap();
    let options: sqlx::sqlite::SqliteConnectOptions = url.parse().unwrap();
    assert_eq!(
        options.get_filename(),
        database_path.canonicalize().unwrap()
    );
    let scripts = dir.path().join("different-root/scripts");
    std::fs::create_dir_all(&scripts).unwrap();
    let script = scripts.join("publish.sh");
    std::fs::write(&script, "printf '%s' \"$MONOBLOG_DB\"\n").unwrap();
    let output = run_publish_script(&script, Duration::from_secs(5), Some(&url))
        .await
        .unwrap();
    assert!(output.status.success());
    assert_eq!(String::from_utf8(output.stdout).unwrap(), url);
    let memory = db::connect("sqlite::memory:").await.unwrap();
    assert!(publish_database_url(&memory).is_err());
    let special_path = dir.path().join("literal%23?.db");
    let special_pool = sqlx::sqlite::SqlitePoolOptions::new()
        .connect_with(
            sqlx::sqlite::SqliteConnectOptions::new()
                .filename(&special_path)
                .create_if_missing(true),
        )
        .await
        .unwrap();
    let special: sqlx::sqlite::SqliteConnectOptions = publish_database_url(&special_pool)
        .unwrap()
        .parse()
        .unwrap();
    assert_eq!(special.get_filename(), special_path.canonicalize().unwrap());
}

#[cfg(unix)]
#[tokio::test]
async fn build_timeout_kills_descendant_processes() {
    let dir = tempfile::tempdir().unwrap();
    let script = dir.path().join("publish.sh");
    let marker = dir.path().join("finished");
    // 子 shell 在超时之后尝试写文件，不能在 API 已报告失败后继续发布。
    std::fs::write(
        &script,
        format!("(sleep 0.3; touch '{}') &\nwait\n", marker.display()),
    )
    .unwrap();
    let result = run_publish_script(&script, Duration::from_millis(50), None).await;
    assert!(result.unwrap_err().contains("timed out"));
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert!(!marker.exists());
}

#[test]
fn parse_build_stats_cases() {
    assert_eq!(
        parse_build_stats("x\nPAGES=12\nWARNINGS=3\n"),
        (Some(12), Some(3))
    );
    assert_eq!(parse_build_stats("no stats"), (None, None));
    assert_eq!(parse_build_stats("PAGES=abc\nWARNINGS=2"), (None, Some(2)));
}

#[test]
fn parse_incremental_stats_accepts_optional_nonnegative_counts() {
    assert_eq!(
        parse_incremental_stats("diagnostic\n RENDERED=2 \nREUSED=8\nREMOVED=0\n"),
        IncrementalBuildStats {
            rendered: Some(2),
            reused: Some(8),
            removed: Some(0),
        }
    );
    assert_eq!(
        parse_incremental_stats("PAGES=4\nWARNINGS=1\n"),
        IncrementalBuildStats::default()
    );
    assert_eq!(
        parse_incremental_stats("RENDERED=-1\nREUSED=abc\nREMOVED=18446744073709551615\n"),
        IncrementalBuildStats::default()
    );
}
