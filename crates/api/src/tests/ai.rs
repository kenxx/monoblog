//! AI 认证、私有配置、输入边界与隔离 Node worker 协议；不连接真实供应商。

use super::{authed_cookie, call, json_req, test_state};
use crate::{
    ai::{observation::Observation, process::AiWorker},
    logging::RequestId,
    router::api_router,
};
use axum::{
    body::to_bytes,
    http::{header, StatusCode},
};
use serde_json::{json, Value};
use std::{path::PathBuf, time::Duration};
use tower::ServiceExt;

mod logging;

fn observation(mode: &'static str) -> Observation {
    Observation::new(
        RequestId::new().0,
        mode,
        if mode == "generate" { "title" } else { "chat" },
    )
}

fn settings() -> Value {
    json!({"enabled":true,"provider":"openai","base_url":"","model":"test-model",
        "temperature":0.7,"max_output_tokens":4096,"searxng_url":"http://127.0.0.1:8080",
        "api_key":"private-test-model-key"})
}

fn context() -> Value {
    json!({"title":"文章标题","content_md":"# 正文\n正在写作。","summary":"","tags":[]})
}
fn generate() -> Value {
    json!({"action":"title","context":context()})
}
fn chat() -> Value {
    json!({"context":context(),"messages":[{"id":"message-1","role":"user","parts":[{"type":"text","text":"给我一些建议"}]}]})
}

async fn configured_app(script: &str) -> (axum::Router, String, tempfile::TempDir) {
    let (mut state, directory) = test_state().await;
    let worker = directory.path().join("worker.mjs");
    std::fs::write(&worker, script).unwrap();
    state.ai_worker = AiWorker {
        node: PathBuf::from("node"),
        script: worker,
        timeout: Duration::from_secs(5),
    };
    let app = api_router(state);
    let cookie = authed_cookie(&app).await;
    assert_eq!(
        call(
            &app,
            json_req(
                "PUT",
                "/api/admin/ai/settings",
                Some(&cookie),
                Some(settings())
            )
        )
        .await
        .0,
        StatusCode::OK
    );
    (app, cookie, directory)
}

#[tokio::test]
async fn ai_routes_require_authentication_and_configuration_is_private() {
    let (state, _directory) = test_state().await;
    let app = api_router(state);
    for (method, uri, body) in [
        ("GET", "/api/admin/ai/settings", None),
        ("POST", "/api/admin/ai/generate", Some(generate())),
        ("POST", "/api/admin/ai/chat", Some(chat())),
    ] {
        assert_eq!(
            call(&app, json_req(method, uri, None, body)).await.0,
            StatusCode::UNAUTHORIZED
        );
    }
    let cookie = authed_cookie(&app).await;
    let (_, default) = call(
        &app,
        json_req("GET", "/api/admin/ai/settings", Some(&cookie), None),
    )
    .await;
    assert_eq!(default["enabled"], false);
    let (status, saved) = call(
        &app,
        json_req(
            "PUT",
            "/api/admin/ai/settings",
            Some(&cookie),
            Some(settings()),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(saved["api_key_set"], true);
    assert!(saved.get("api_key").is_none());
    assert!(!saved.to_string().contains("private-test-model-key"));
    let (_, normal) = call(
        &app,
        json_req("GET", "/api/admin/settings", Some(&cookie), None),
    )
    .await;
    assert!(normal["settings"].get("ai:model").is_none());
    let mut request = json_req(
        "PUT",
        "/api/admin/ai/settings",
        Some(&cookie),
        Some(settings()),
    );
    request
        .headers_mut()
        .insert(header::HOST, "blog.example".parse().unwrap());
    request
        .headers_mut()
        .insert(header::ORIGIN, "https://other.example".parse().unwrap());
    assert_eq!(call(&app, request).await.0, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn disabled_ai_invalid_inputs_and_concurrency_fail_before_starting_worker() {
    let (state, _directory) = test_state().await;
    let semaphore = state.ai_work.clone();
    let app = api_router(state);
    let cookie = authed_cookie(&app).await;
    assert_eq!(
        call(
            &app,
            json_req(
                "POST",
                "/api/admin/ai/generate",
                Some(&cookie),
                Some(generate())
            )
        )
        .await
        .0,
        StatusCode::SERVICE_UNAVAILABLE
    );
    for count in [0, 11] {
        let mut input = generate();
        input["tag_count"] = json!(count);
        assert_eq!(
            call(
                &app,
                json_req("POST", "/api/admin/ai/generate", Some(&cookie), Some(input))
            )
            .await
            .0,
            StatusCode::BAD_REQUEST
        );
    }
    let mut input = chat();
    input["messages"][0]["role"] = json!("system");
    assert_eq!(
        call(
            &app,
            json_req("POST", "/api/admin/ai/chat", Some(&cookie), Some(input))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    let mut input = generate();
    input["context"]["content_md"] = json!("x".repeat(262145));
    assert_eq!(
        call(
            &app,
            json_req("POST", "/api/admin/ai/generate", Some(&cookie), Some(input))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    call(
        &app,
        json_req(
            "PUT",
            "/api/admin/ai/settings",
            Some(&cookie),
            Some(settings()),
        ),
    )
    .await;
    let _permits = semaphore.acquire_many(2).await.unwrap();
    assert_eq!(
        call(
            &app,
            json_req(
                "POST",
                "/api/admin/ai/generate",
                Some(&cookie),
                Some(generate())
            )
        )
        .await
        .0,
        StatusCode::TOO_MANY_REQUESTS
    );
}

#[tokio::test]
async fn worker_receives_private_configuration_over_stdin_and_generate_is_validated() {
    let script = r#"let input='';for await (const chunk of process.stdin) input+=chunk;
const value=JSON.parse(input);
if(value.mode!=='generate'||value.config.api_key!=='private-test-model-key'||!Array.isArray(value.categories)||!Array.isArray(value.tags)||process.env.DATABASE_URL) process.exit(1);
process.stdout.write(JSON.stringify({action:'title',text:value.request.context.title+'已润色'}));"#;
    let (app, cookie, _directory) = configured_app(script).await;
    let (status, response) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/ai/generate",
            Some(&cookie),
            Some(generate()),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(response["text"], "文章标题已润色");
    assert!(!response.to_string().contains("private-test-model-key"));
}

#[tokio::test]
async fn worker_failure_does_not_expose_stderr_or_error_json() {
    for script in [
        "console.error('private-test-model-key');process.exit(1)",
        "console.log(JSON.stringify({error:'private-test-model-key'}))",
        "console.log(JSON.stringify({action:'title',text:'ok',api_key:'private-test-model-key'}))",
    ] {
        let (app, cookie, _directory) = configured_app(script).await;
        let (status, response) = call(
            &app,
            json_req(
                "POST",
                "/api/admin/ai/generate",
                Some(&cookie),
                Some(generate()),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_GATEWAY);
        assert!(!response.to_string().contains("private-test-model-key"));
    }
}

#[tokio::test]
async fn generated_slug_uses_text_and_rejects_invalid_worker_results() {
    let script = r#"let input='';for await (const chunk of process.stdin) input+=chunk;
const value=JSON.parse(input);if(value.request.action!=='slug') process.exit(1);
process.stdout.write(JSON.stringify({action:'slug',text:value.request.context.summary}));"#;
    let (app, cookie, _directory) = configured_app(script).await;
    for slug in ["ai-writing".to_string(), "0".to_string(), "a".repeat(200)] {
        let mut input = generate();
        input["action"] = json!("slug");
        input["context"]["summary"] = json!(slug);
        let (status, response) = call(
            &app,
            json_req("POST", "/api/admin/ai/generate", Some(&cookie), Some(input)),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(response["action"], "slug");
        assert_eq!(response["text"], slug);
    }
    for slug in [
        "".to_string(),
        "Title".to_string(),
        "中文".to_string(),
        "a b".to_string(),
        "-slug".to_string(),
        "slug-".to_string(),
        "a--b".to_string(),
        "a_b".to_string(),
        "a/b".to_string(),
        "a".repeat(201),
    ] {
        let mut input = generate();
        input["action"] = json!("slug");
        input["context"]["summary"] = json!(slug);
        let (status, response) = call(
            &app,
            json_req("POST", "/api/admin/ai/generate", Some(&cookie), Some(input)),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_GATEWAY, "invalid slug: {slug}");
        assert!(response.get("text").is_none());
    }
}

#[tokio::test]
async fn chat_stream_has_sdk_headers_and_forwards_ui_message_events() {
    let script = r#"for await (const chunk of process.stdin) {};
process.stdout.write('data: {"type":"start","messageId":"answer"}\n\ndata: {"type":"text-start","id":"part"}\n\ndata: {"type":"text-delta","id":"part","delta":"建议"}\n\ndata: {"type":"text-end","id":"part"}\n\ndata: {"type":"finish"}\n\ndata: [DONE]\n\n');"#;
    let (app, cookie, _directory) = configured_app(script).await;
    let response = app
        .oneshot(json_req(
            "POST",
            "/api/admin/ai/chat",
            Some(&cookie),
            Some(chat()),
        ))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["x-vercel-ai-ui-message-stream"], "v1");
    assert_eq!(
        response.headers()[header::CONTENT_TYPE],
        "text/event-stream"
    );
    let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
    assert!(String::from_utf8(bytes.to_vec()).unwrap().contains("建议"));
}

#[tokio::test]
async fn worker_timeout_is_bounded_and_releases_concurrency() {
    let directory = tempfile::tempdir().unwrap();
    let script = directory.path().join("sleep.mjs");
    std::fs::write(
        &script,
        "for await (const chunk of process.stdin) {};setTimeout(()=>{},10000)",
    )
    .unwrap();
    let worker = AiWorker {
        node: "node".into(),
        script,
        timeout: Duration::from_millis(40),
    };
    let semaphore = std::sync::Arc::new(tokio::sync::Semaphore::new(1));
    let permit = semaphore.clone().acquire_owned().await.unwrap();
    let observation = observation("generate");
    let error = worker
        .generate(b"{}", permit, &observation)
        .await
        .err()
        .unwrap();
    observation.error(&error);
    assert_eq!(
        axum::response::IntoResponse::into_response(error).status(),
        StatusCode::GATEWAY_TIMEOUT
    );
    assert_eq!(semaphore.available_permits(), 1);
}

#[tokio::test]
async fn dropping_chat_response_cancels_worker_and_releases_concurrency() {
    let directory = tempfile::tempdir().unwrap();
    let script = directory.path().join("sleep.mjs");
    let pid_file = directory.path().join("worker.pid");
    let pid_path = serde_json::to_string(pid_file.to_str().unwrap()).unwrap();
    std::fs::write(
        &script,
        format!("import {{writeFileSync}} from 'node:fs';for await (const chunk of process.stdin) {{}};writeFileSync({pid_path},String(process.pid));setTimeout(()=>{{}},10000)"),
    )
    .unwrap();
    let worker = AiWorker {
        node: "node".into(),
        script,
        timeout: Duration::from_secs(10),
    };
    let semaphore = std::sync::Arc::new(tokio::sync::Semaphore::new(1));
    let permit = semaphore.clone().acquire_owned().await.unwrap();
    let response = worker
        .chat(b"{}", permit, observation("chat"))
        .await
        .unwrap();
    tokio::time::timeout(Duration::from_secs(2), async {
        while !pid_file.is_file() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
    #[cfg(unix)]
    let pid = std::fs::read_to_string(&pid_file)
        .unwrap()
        .parse::<i32>()
        .unwrap();
    drop(response);
    tokio::time::timeout(Duration::from_secs(1), async {
        while semaphore.available_permits() == 0 {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    assert_eq!(semaphore.available_permits(), 1);
    #[cfg(unix)]
    tokio::time::timeout(Duration::from_secs(2), async {
        // SAFETY: PID 来自本测试隔离的 Node worker，信号 0 只检查进程是否仍存在。
        while unsafe { libc::kill(pid, 0) } == 0 {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn incomplete_chat_stream_is_reported_as_a_safe_error() {
    let directory = tempfile::tempdir().unwrap();
    let script = directory.path().join("incomplete.mjs");
    std::fs::write(&script, "for await (const chunk of process.stdin) {};process.stdout.write('data: {\"type\":\"start\"}\\n\\n')").unwrap();
    let worker = AiWorker {
        node: "node".into(),
        script,
        timeout: Duration::from_secs(2),
    };
    let semaphore = std::sync::Arc::new(tokio::sync::Semaphore::new(1));
    let response = worker
        .chat(
            b"{}",
            semaphore.clone().acquire_owned().await.unwrap(),
            observation("chat"),
        )
        .await
        .unwrap();
    let bytes = to_bytes(response.into_body(), 4096).await.unwrap();
    let stream = String::from_utf8(bytes.to_vec()).unwrap();
    assert!(stream.contains("\"type\":\"error\""));
    assert!(stream.contains("data: [DONE]"));
    assert_eq!(semaphore.available_permits(), 1);
}
