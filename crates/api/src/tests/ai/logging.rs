//! 安全日志捕获与 AI 请求完成语义；每个 future 使用独立 subscriber。

use super::{chat, configured_app, generate, observation};
use crate::tests::{authed_cookie, call, json_req, test_state};
use crate::{ai::process::AiWorker, router::api_router};
use axum::{body::to_bytes, http::StatusCode};
use serde_json::{json, Value};
use std::{sync::Arc, time::Duration};
use tower::ServiceExt;
use tracing::instrument::WithSubscriber;
mod capture;
use capture::Capture;

fn worker(script: &str, timeout: Duration) -> (AiWorker, tempfile::TempDir) {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("worker.mjs");
    std::fs::write(&path, script).unwrap();
    (
        AiWorker {
            node: "node".into(),
            script: path,
            timeout,
        },
        directory,
    )
}

async fn permit() -> tokio::sync::OwnedSemaphorePermit {
    Arc::new(tokio::sync::Semaphore::new(1))
        .acquire_owned()
        .await
        .unwrap()
}

#[tokio::test]
async fn generate_success_records_usage_and_safe_identity_after_output_validation() {
    let script = r#"for await(const input of process.stdin) {};
console.error('private-test-model-key private-provider-detail');
console.error(JSON.stringify({event:'usage',input_tokens:41,output_tokens:9,total_tokens:50,cached_input_tokens:12,reasoning_tokens:2,finish_reason:'stop',tool_calls:0}));
console.log(JSON.stringify({action:'title',text:'private-result-marker'}));"#;
    let (app, cookie, _directory) = configured_app(script).await;
    let capture = Capture::new();
    let mut request = generate();
    request["context"]["content_md"] = json!("private-prompt-marker");
    let response = app
        .oneshot(json_req(
            "POST",
            "/api/admin/ai/generate",
            Some(&cookie),
            Some(request),
        ))
        .with_subscriber(capture.dispatcher.clone())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let http = capture
        .text()
        .lines()
        .map(|line| serde_json::from_str::<Value>(line).unwrap())
        .find(|event| event["target"] == "monoblog_http")
        .unwrap();
    let done = capture.completed();
    assert_eq!(done["fields"]["request_id"], http["fields"]["request_id"]);
    assert_eq!(done["fields"]["outcome"], "success");
    assert_eq!(done["fields"]["provider"], "openai");
    assert_eq!(done["fields"]["model"], "test-model");
    assert_eq!(done["fields"]["input_tokens"], 41);
    assert_eq!(done["fields"]["output_tokens"], 9);
    assert_eq!(done["fields"]["total_tokens"], 50);
    assert_eq!(done["fields"]["cached_input_tokens"], 12);
    assert_eq!(done["fields"]["reasoning_tokens"], 2);
    assert_eq!(done["fields"]["tool_calls"], 0);
    assert_eq!(done["fields"]["finish_reason"], "stop");
    capture.assert_private();
}

#[tokio::test]
async fn invalid_generation_keeps_billable_usage_but_never_logs_success() {
    let script = r#"for await(const input of process.stdin) {};
console.error(JSON.stringify({event:'usage',input_tokens:20,output_tokens:4,total_tokens:24,finish_reason:'length'}));
console.log(JSON.stringify({action:'title',text:'',detail:'private-provider-detail'}));"#;
    let (app, cookie, _directory) = configured_app(script).await;
    let capture = Capture::new();
    let (status, _) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/ai/generate",
            Some(&cookie),
            Some(generate()),
        ),
    )
    .with_subscriber(capture.dispatcher.clone())
    .await;
    assert_eq!(status, StatusCode::BAD_GATEWAY);
    let done = capture.completed();
    assert_eq!(done["level"], "ERROR");
    assert_eq!(done["fields"]["outcome"], "error");
    assert_eq!(done["fields"]["error_kind"], "output_validation");
    assert_eq!(done["fields"]["total_tokens"], 24);
    assert_eq!(done["fields"]["finish_reason"], "length");
    capture.assert_private();
}

#[tokio::test]
async fn chat_does_not_complete_at_http_200_and_finishes_once_after_stream_eof() {
    let script = r#"for await(const input of process.stdin) {};
console.error(JSON.stringify({event:'usage',input_tokens:30,output_tokens:10,total_tokens:40,tool_calls:2}));
process.stdout.write('data: {"type":"text-delta","id":"part","delta":"private-result-marker"}\n\ndata: [DONE]\n\n');"#;
    let (app, cookie, _directory) = configured_app(script).await;
    let capture = Capture::new();
    let response = app
        .oneshot(json_req(
            "POST",
            "/api/admin/ai/chat",
            Some(&cookie),
            Some(chat()),
        ))
        .with_subscriber(capture.dispatcher.clone())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(capture
        .events()
        .iter()
        .all(|event| event["fields"]["event"] != "ai_request_finished"));
    to_bytes(response.into_body(), 4096).await.unwrap();
    let done = capture.completed();
    assert_eq!(done["fields"]["outcome"], "success");
    assert_eq!(done["fields"]["status"], 200);
    assert_eq!(done["fields"]["tool_calls"], 2);
    assert_eq!(done["fields"]["total_tokens"], 40);
    capture.assert_private();
}

#[tokio::test]
async fn upstream_chat_failure_is_error_even_when_http_status_is_200() {
    let script = r#"for await(const input of process.stdin) {};
console.error(JSON.stringify({event:'error',kind:'upstream',upstream_status:503}));
console.error('private-test-model-key private-provider-detail');
process.stdout.write('data: {"type":"error","errorText":"safe failure"}\n\ndata: [DONE]\n\n');"#;
    let (app, cookie, _directory) = configured_app(script).await;
    let capture = Capture::new();
    let response = app
        .oneshot(json_req(
            "POST",
            "/api/admin/ai/chat",
            Some(&cookie),
            Some(chat()),
        ))
        .with_subscriber(capture.dispatcher.clone())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = to_bytes(response.into_body(), 4096).await.unwrap();
    assert_eq!(
        String::from_utf8(bytes.to_vec())
            .unwrap()
            .matches("\"type\":\"error\"")
            .count(),
        1
    );
    let done = capture.completed();
    assert_eq!(done["level"], "ERROR");
    assert_eq!(done["fields"]["outcome"], "error");
    assert_eq!(done["fields"]["error_kind"], "upstream");
    assert_eq!(done["fields"]["upstream_status"], 503);
    assert_eq!(done["fields"]["status"], 200);
    assert!(done["fields"].get("total_tokens").is_none());
    capture.assert_private();
}

#[tokio::test]
async fn timeout_incomplete_stream_and_dropped_body_each_complete_exactly_once() {
    for (script, timeout, expected) in [
        ("for await(const input of process.stdin) {};setTimeout(()=>{},10000)", Duration::from_millis(40), "timeout"),
        ("for await(const input of process.stdin) {};process.stdout.write('data: {\"type\":\"start\"}\\n\\n')", Duration::from_secs(2), "error"),
        ("for await(const input of process.stdin) {};setTimeout(()=>{},10000)", Duration::from_secs(2), "cancelled"),
    ] {
        let (worker, _directory) = worker(script, timeout);
        let capture = Capture::new();
        let response = async { worker.chat(b"{}", permit().await, observation("chat")).await.unwrap() }
            .with_subscriber(capture.dispatcher.clone()).await;
        if expected == "cancelled" { drop(response); }
        else { to_bytes(response.into_body(), 4096).await.unwrap(); }
        tokio::task::yield_now().await;
        let done = capture.completed();
        assert_eq!(done["fields"]["outcome"], expected);
        if expected == "error" { assert_eq!(done["fields"]["error_kind"], "incomplete_stream"); }
        capture.assert_private();
    }
}

#[tokio::test]
async fn generate_timeout_and_cancelled_future_are_observable_without_double_completion() {
    let (worker, _directory) = worker(
        "for await(const input of process.stdin) {};setTimeout(()=>{},10000)",
        Duration::from_millis(40),
    );
    let capture = Capture::new();
    async {
        let observation = observation("generate");
        let error = worker
            .generate(b"{}", permit().await, &observation)
            .await
            .err()
            .unwrap();
        observation.error(&error);
    }
    .with_subscriber(capture.dispatcher.clone())
    .await;
    let done = capture.completed();
    assert_eq!(done["fields"]["outcome"], "timeout");
    assert_eq!(done["level"], "ERROR");
    assert_eq!(done["fields"]["status"], 504);

    let (worker, _directory) = self::worker(
        "for await(const input of process.stdin) {};setTimeout(()=>{},10000)",
        Duration::from_secs(5),
    );
    let capture = Capture::new();
    let task = tokio::spawn(
        async move {
            let observation = observation("generate");
            let _ = worker.generate(b"{}", permit().await, &observation).await;
        }
        .with_subscriber(capture.dispatcher.clone()),
    );
    tokio::time::timeout(Duration::from_secs(1), async {
        while capture.events().is_empty() {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    task.abort();
    let _ = task.await;
    let done = capture.completed();
    assert_eq!(done["fields"]["outcome"], "cancelled");
    assert_eq!(done["fields"]["status"], 499);
}

#[tokio::test]
async fn stderr_is_bounded_drained_and_accepts_only_whitelisted_events() {
    let script = r#"console.error(JSON.stringify({event:'usage',input_tokens:999,api_key:'private-test-model-key'}));
console.error(JSON.stringify({event:'error',kind:'private-provider-detail',upstream_status:599}));
console.error(JSON.stringify({event:'usage',input_tokens:7,output_tokens:3,total_tokens:10}));
process.stderr.write('private-test-model-key'.repeat(7000)+'\n');
console.error(JSON.stringify({event:'error',kind:'upstream',upstream_status:503}));
for await(const input of process.stdin) {};
console.log(JSON.stringify({action:'title',text:'safe title'}));"#;
    let (app, cookie, _directory) = configured_app(script).await;
    let capture = Capture::new();
    let mut request = generate();
    request["context"]["content_md"] = json!("x".repeat(200 * 1024));
    let (status, _) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/ai/generate",
            Some(&cookie),
            Some(request),
        ),
    )
    .with_subscriber(capture.dispatcher.clone())
    .await;
    assert_eq!(status, StatusCode::OK);
    let done = capture.completed();
    assert_eq!(done["fields"]["outcome"], "success");
    assert_eq!(done["fields"]["input_tokens"], 7);
    assert_eq!(done["fields"]["total_tokens"], 10);
    assert!(done["fields"].get("error_kind").is_none());
    capture.assert_private();
}

#[tokio::test]
async fn configuration_validation_json_extraction_and_busy_rejections_are_logged() {
    let (state, _directory) = test_state().await;
    let semaphore = state.ai_work.clone();
    let app = api_router(state);
    let cookie = authed_cookie(&app).await;
    for (request, expected, kind) in [
        (generate(), StatusCode::SERVICE_UNAVAILABLE, "configuration"),
        (
            json!({"action":"private-prompt-marker","context":{}}),
            StatusCode::UNPROCESSABLE_ENTITY,
            "request_validation",
        ),
        (
            json!({"action":"tags","context":super::context(),"tag_count":11}),
            StatusCode::BAD_REQUEST,
            "request_validation",
        ),
    ] {
        let capture = Capture::new();
        let (status, _) = call(
            &app,
            json_req(
                "POST",
                "/api/admin/ai/generate",
                Some(&cookie),
                Some(request),
            ),
        )
        .with_subscriber(capture.dispatcher.clone())
        .await;
        assert_eq!(status, expected);
        let done = capture.completed();
        assert_eq!(done["level"], "WARN");
        assert_eq!(done["fields"]["outcome"], "rejected");
        assert_eq!(done["fields"]["error_kind"], kind);
        capture.assert_private();
    }
    call(
        &app,
        json_req(
            "PUT",
            "/api/admin/ai/settings",
            Some(&cookie),
            Some(super::settings()),
        ),
    )
    .await;
    let _permits = semaphore.acquire_many(2).await.unwrap();
    let capture = Capture::new();
    let (status, _) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/ai/generate",
            Some(&cookie),
            Some(generate()),
        ),
    )
    .with_subscriber(capture.dispatcher.clone())
    .await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(capture.completed()["fields"]["error_kind"], "busy");
}
