use super::{authed_cookie, call, json_req, test_state};
use crate::{local_media::MAX_UPLOAD_BYTES, router::build_router};
use axum::{body::Body, http::StatusCode};

#[tokio::test]
async fn preparation_is_authenticated_same_origin_and_validates_kind_and_body_limit() {
    let (state, _directory) = test_state().await;
    let app = build_router(state);
    let request = json_req("POST", "/api/admin/media/prepare/image", None, None);
    assert_eq!(call(&app, request).await.0, StatusCode::UNAUTHORIZED);
    let cookie = authed_cookie(&app).await;
    let mut request = json_req(
        "POST",
        "/api/admin/media/prepare/image",
        Some(&cookie),
        None,
    );
    request
        .headers_mut()
        .insert("origin", "https://elsewhere.example".parse().unwrap());
    request
        .headers_mut()
        .insert("host", "localhost".parse().unwrap());
    assert_eq!(call(&app, request).await.0, StatusCode::FORBIDDEN);
    let (status, value) = call(
        &app,
        json_req(
            "POST",
            "/api/admin/media/prepare/image",
            Some(&cookie),
            None,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(value["error"], "media file is empty");
    assert_eq!(
        call(
            &app,
            json_req(
                "POST",
                "/api/admin/media/prepare/audio",
                Some(&cookie),
                None
            )
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    let mut request = json_req(
        "POST",
        "/api/admin/media/prepare/image",
        Some(&cookie),
        None,
    );
    *request.body_mut() = Body::from(vec![0; MAX_UPLOAD_BYTES + 1]);
    assert_eq!(call(&app, request).await.0, StatusCode::PAYLOAD_TOO_LARGE);
}
