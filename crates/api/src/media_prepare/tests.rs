use super::*;
use tokio::process::Command;

#[tokio::test]
async fn only_two_conversions_can_run_at_once() {
    let first = CONVERSIONS.try_acquire().unwrap();
    let second = CONVERSIONS.try_acquire().unwrap();
    let result = prepare(Path("image".into()), Bytes::from_static(b"input")).await;
    assert_eq!(result.status(), StatusCode::TOO_MANY_REQUESTS);
    drop(first);
    drop(second);
    assert_eq!(CONVERSIONS.available_permits(), 2);
}

#[tokio::test]
async fn missing_runtime_and_decoder_failures_have_distinct_errors() {
    let error = process::run(
        Command::new("/nonexistent/monoblog-magick"),
        "ImageMagick",
        Duration::from_secs(1),
    )
    .await
    .unwrap_err();
    assert_eq!(error.status, StatusCode::SERVICE_UNAVAILABLE);
    assert!(error.message.contains("ImageMagick runtime is unavailable"));
    let mut failing = Command::new("sh");
    failing.args(["-c", "printf 'unknown format' >&2; exit 1"]);
    let error = process::run(failing, "FFmpeg", Duration::from_secs(1))
        .await
        .unwrap_err();
    assert_eq!(error.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(error.message.contains("unknown format"));
}

#[tokio::test]
async fn processor_output_is_bounded_but_drained() {
    let mut command = Command::new("sh");
    command.args([
        "-c",
        "head -c 200000 /dev/zero; head -c 200000 /dev/zero >&2",
    ]);
    let output = process::run(command, "test processor", Duration::from_secs(2))
        .await
        .unwrap();
    assert_eq!(output.len(), 64 * 1024);
}

#[cfg(unix)]
#[tokio::test]
async fn timeout_kills_descendants_and_request_cancellation_drops_the_process_group() {
    for cancel in [false, true] {
        let directory = tempfile::tempdir().unwrap();
        let marker = directory.path().join("escaped");
        let mut command = Command::new("sh");
        command
            .args(["-c", "(sleep 0.3; touch \"$1\") & wait", "test"])
            .arg(&marker);
        if cancel {
            let task = tokio::spawn(process::run(
                command,
                "test processor",
                Duration::from_secs(2),
            ));
            tokio::time::sleep(Duration::from_millis(50)).await;
            task.abort();
            let _ = task.await;
        } else {
            let error = process::run(command, "test processor", Duration::from_millis(50))
                .await
                .unwrap_err();
            assert_eq!(error.status, StatusCode::GATEWAY_TIMEOUT);
        }
        tokio::time::sleep(Duration::from_millis(400)).await;
        assert!(!marker.exists(), "child process escaped cleanup");
    }
}

#[tokio::test]
async fn multipart_metadata_is_a_text_field_and_binary_parts_keep_their_bytes() {
    let large = vec![0, 255, b'\r', b'\n', 3];
    let prepared = Prepared {
        metadata: Metadata {
            duration_ms: Some(2975),
            format: Some("mov,mp4".into()),
        },
        large: large.clone(),
        thumb: b"thumb bytes".to_vec(),
        video: Some(b"video bytes".to_vec()),
    };
    let response = multipart::response(prepared);
    assert_eq!(
        response.headers()[axum::http::header::CACHE_CONTROL],
        "no-store"
    );
    let content_type = response.headers()[axum::http::header::CONTENT_TYPE]
        .to_str()
        .unwrap()
        .to_string();
    let boundary = content_type
        .strip_prefix("multipart/form-data; boundary=")
        .unwrap();
    assert!(boundary.len() > 30);
    let bytes = axum::body::to_bytes(response.into_body(), 4096)
        .await
        .unwrap();
    let text = String::from_utf8_lossy(&bytes);
    assert!(text.contains("name=\"metadata\"\r\nContent-Type: application/json\r\n\r\n"));
    assert!(!text.contains("name=\"metadata\"; filename"));
    assert!(text.contains("\"duration_ms\":2975"));
    for (name, mime) in [
        ("large.webp", "image/webp"),
        ("thumb.webp", "image/webp"),
        ("video.mp4", "video/mp4"),
    ] {
        assert!(text.contains(&format!("filename=\"{name}\"\r\nContent-Type: {mime}")));
    }
    assert!(bytes.windows(large.len()).any(|window| window == large));
    assert!(bytes.ends_with(format!("--{boundary}--\r\n").as_bytes()));
}
