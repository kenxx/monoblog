use super::*;
use axum::{body::Body, http::Request, middleware, routing::post, Extension, Router};
use serde_json::Value;
use std::{
    io::Write,
    sync::{Arc, Mutex},
};
use tower::ServiceExt;
use tracing::instrument::WithSubscriber;

#[derive(Clone)]
struct Capture(Arc<Mutex<Vec<u8>>>);

impl Write for Capture {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[tokio::test]
async fn access_logs_correlate_ids_and_exclude_private_http_data() {
    let captured = Arc::new(Mutex::new(Vec::new()));
    let writer = captured.clone();
    let subscriber = fmt::Subscriber::builder()
        .json()
        .with_ansi(false)
        .with_writer(move || Capture(writer.clone()))
        .finish();
    let app = Router::new()
        .route(
            "/api/test/{id}",
            post(|Extension(id): Extension<RequestId>| async move {
                (axum::http::StatusCode::BAD_GATEWAY, id.0)
            }),
        )
        .layer(middleware::from_fn(super::request));
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/test/private-slug?api_key=private-query")
                .header("cookie", "private-session")
                .header("authorization", "Bearer private-key")
                .body(Body::from("private-password private-body"))
                .unwrap(),
        )
        .with_subscriber(subscriber)
        .await
        .unwrap();
    let body = axum::body::to_bytes(response.into_body(), 4096)
        .await
        .unwrap();
    let text = String::from_utf8(captured.lock().unwrap().clone()).unwrap();
    let event: Value = serde_json::from_str(text.trim()).unwrap();
    assert_eq!(event["fields"]["event"], "http_response");
    assert_eq!(event["fields"]["route"], "/api/test/{id}");
    assert_eq!(event["fields"]["status"], 502);
    assert_eq!(event["level"], "ERROR");
    assert_eq!(
        event["fields"]["request_id"],
        String::from_utf8(body.to_vec()).unwrap()
    );
    assert!(event["fields"]["elapsed_ms"].is_u64());
    assert!(!text.contains("private-"));
}

#[tokio::test]
async fn concurrent_internal_errors_keep_their_own_request_context() {
    let captured = Arc::new(Mutex::new(Vec::new()));
    let writer = captured.clone();
    let subscriber = fmt::Subscriber::builder()
        .json()
        .with_ansi(false)
        .with_writer(move || Capture(writer.clone()))
        .finish();
    let app = Router::new()
        .route(
            "/api/test",
            post(|Extension(id): Extension<RequestId>| async move {
                tokio::task::yield_now().await;
                tracing::error!(
                    event = "internal_error",
                    error_kind = "database",
                    "internal API error"
                );
                (axum::http::StatusCode::INTERNAL_SERVER_ERROR, id.0)
            }),
        )
        .layer(middleware::from_fn(super::request));
    let requests = async {
        let request = || {
            Request::builder()
                .method("POST")
                .uri("/api/test")
                .body(Body::empty())
                .unwrap()
        };
        tokio::join!(app.clone().oneshot(request()), app.oneshot(request()))
    }
    .with_subscriber(subscriber)
    .await;
    let mut ids = Vec::new();
    for response in [requests.0, requests.1] {
        let bytes = axum::body::to_bytes(response.unwrap().into_body(), 4096)
            .await
            .unwrap();
        ids.push(String::from_utf8(bytes.to_vec()).unwrap());
    }
    assert_ne!(ids[0], ids[1]);
    let text = String::from_utf8(captured.lock().unwrap().clone()).unwrap();
    let events = text
        .lines()
        .map(|line| serde_json::from_str::<Value>(line).unwrap())
        .collect::<Vec<_>>();
    for id in ids {
        assert_eq!(
            events
                .iter()
                .filter(|event| event["fields"]["event"] == "internal_error"
                    && event["span"]["request_id"] == id)
                .count(),
            1
        );
        assert_eq!(
            events
                .iter()
                .filter(|event| event["fields"]["event"] == "http_response"
                    && event["fields"]["request_id"] == id)
                .count(),
            1
        );
    }
}

#[test]
fn filters_are_explicit_and_sql_values_never_become_debug_logs() {
    assert!(filter("invalid=verbose-level").is_err());
    let captured = Arc::new(Mutex::new(Vec::new()));
    let writer = captured.clone();
    let subscriber = tracing_subscriber::registry()
        .with(filter_fn(no_private_sql))
        .with(filter("trace,[private_span]=trace").unwrap())
        .with(
            fmt::layer()
                .json()
                .with_writer(move || Capture(writer.clone())),
        );
    tracing::subscriber::with_default(subscriber, || {
        tracing::info!(target: "monoblog_ai", event = "ai_started", "AI request started");
        tracing::debug!(target: "sqlx::query", sql = "private-setting", "executed query");
        let span = tracing::info_span!("private_span");
        let _entered = span.enter();
        tracing::debug!(target: "sqlx::query", sql = "private-setting", "executed query");
        tracing::trace!(target: "sqlx::explain", sql = "private-setting", "explained query");
    });
    let text = String::from_utf8(captured.lock().unwrap().clone()).unwrap();
    assert!(text.contains("ai_started"));
    assert!(!text.contains("private-setting"));
}

#[test]
fn daily_file_logs_append_json_flush_on_shutdown_and_bound_retention() {
    let directory = tempfile::tempdir().unwrap();
    for day in 1..=20 {
        std::fs::write(
            directory
                .path()
                .join(format!("monoblog-api.2020-01-{day:02}.jsonl")),
            "old\n",
        )
        .unwrap();
    }
    let unrelated = directory.path().join("unrelated.log");
    std::fs::write(&unrelated, "keep").unwrap();
    for outcome in ["success", "cancelled"] {
        let appender = file_appender(directory.path()).unwrap();
        let (writer, guard) = tracing_appender::non_blocking(appender);
        let subscriber = fmt::Subscriber::builder()
            .json()
            .with_writer(writer)
            .finish();
        tracing::subscriber::with_default(subscriber, || {
            tracing::info!(target: "monoblog_ai", event = "ai_finished", outcome, "AI request finished");
        });
        drop(guard);
    }
    let files = std::fs::read_dir(directory.path())
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| {
            path.extension()
                .is_some_and(|extension| extension == "jsonl")
        })
        .collect::<Vec<_>>();
    assert!(files.len() <= 14);
    assert_eq!(std::fs::read_to_string(unrelated).unwrap(), "keep");
    let current = files
        .into_iter()
        .find(|path| {
            !path
                .file_name()
                .unwrap()
                .to_string_lossy()
                .contains("2020-")
        })
        .unwrap();
    let lines = std::fs::read_to_string(current)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str::<Value>(line).unwrap())
        .collect::<Vec<_>>();
    assert_eq!(lines.len(), 2);
    assert_eq!(lines[0]["fields"]["outcome"], "success");
    assert_eq!(lines[1]["fields"]["outcome"], "cancelled");
}
