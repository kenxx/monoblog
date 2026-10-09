//! 本地上传路由的认证、公开目录隔离和请求体大小契约。

use super::{authed_cookie, test_state};
use crate::{local_media::MAX_UPLOAD_BYTES, router::api_router};
use axum::{
    body::Body,
    http::{header, Request, StatusCode},
};
use tower::ServiceExt;

fn upload(cookie: Option<&str>, key: &str, body: Vec<u8>) -> Request<Body> {
    let mut request = Request::builder()
        .method("PUT")
        .uri(format!("/api/admin/media/local/{key}"))
        .header(header::CONTENT_TYPE, "application/octet-stream");
    if let Some(cookie) = cookie {
        request = request.header(header::COOKIE, cookie);
    }
    request.body(Body::from(body)).unwrap()
}

#[tokio::test]
async fn authenticated_local_upload_is_public_without_exposing_private_data() {
    let (state, _directory) = test_state().await;
    let root = state.media_root.clone();
    std::fs::write(root.parent().unwrap().join("private.txt"), "private data").unwrap();
    let app = api_router(state);
    let key = "media/2026/10/local-test.png";
    let response = app
        .clone()
        .oneshot(upload(None, key, b"image".to_vec()))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    let cookie = authed_cookie(&app).await;
    let mut cross_origin = upload(Some(&cookie), key, b"image".to_vec());
    cross_origin
        .headers_mut()
        .insert(header::HOST, "localhost:3000".parse().unwrap());
    cross_origin
        .headers_mut()
        .insert(header::ORIGIN, "https://evil.example".parse().unwrap());
    assert_eq!(
        app.clone().oneshot(cross_origin).await.unwrap().status(),
        StatusCode::FORBIDDEN
    );
    assert!(!root.join(key).exists());
    let response = app
        .clone()
        .oneshot(upload(Some(&cookie), key, b"image".to_vec()))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NO_CONTENT);
    assert_eq!(std::fs::read(root.join(key)).unwrap(), b"image");
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/uploads/{key}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response.headers()[header::X_CONTENT_TYPE_OPTIONS],
        "nosniff"
    );
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    assert_eq!(body.as_ref(), b"image");
    for uri in [
        "/data/private.txt",
        "/uploads/%2e%2e/private.txt",
        "/uploads/missing.png",
    ] {
        let response = app
            .clone()
            .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND, "{uri}");
    }
}

#[tokio::test]
async fn local_upload_route_overrides_the_default_limit_but_enforces_fifty_megabytes() {
    let (state, _directory) = test_state().await;
    let root = state.media_root.clone();
    let app = api_router(state);
    let cookie = authed_cookie(&app).await;
    let key = "media/2026/10/large-file.bin";
    let response = app
        .clone()
        .oneshot(upload(Some(&cookie), key, vec![42; 3 * 1024 * 1024]))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NO_CONTENT);
    assert_eq!(
        std::fs::metadata(root.join(key)).unwrap().len(),
        3 * 1024 * 1024
    );
    let oversized = "media/2026/10/oversized-file.bin";
    let response = app
        .oneshot(upload(
            Some(&cookie),
            oversized,
            vec![0; MAX_UPLOAD_BYTES + 1],
        ))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
    assert!(!root.join(oversized).exists());
}
