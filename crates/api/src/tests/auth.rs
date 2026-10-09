//! 鉴权、来源校验、Cookie 与可信代理契约。

use super::login;
use super::{authed_cookie, call, json_req, test_state};
use crate::auth::client_ip;
use crate::router::build_router;
use axum::http::StatusCode;
use axum::http::{header, HeaderMap};
use monoblog_core::auth;
use serde_json::json;
use std::{collections::HashSet, net::IpAddr};
use tower::ServiceExt;

#[test]
fn forwarded_ip_requires_a_trusted_proxy_and_ignores_spoofed_prefix() {
    let peer: IpAddr = "127.0.0.1".parse().unwrap();
    let client: IpAddr = "192.0.2.4".parse().unwrap();
    let proxies = HashSet::from([peer, "10.0.0.1".parse().unwrap()]);
    let mut headers = HeaderMap::new();
    headers.insert(
        "x-forwarded-for",
        "198.51.100.1, 192.0.2.4, 10.0.0.1".parse().unwrap(),
    );
    assert_eq!(client_ip(peer, &headers, &proxies), client);
    assert_eq!(client_ip(client, &headers, &proxies), client);
    headers.insert("x-forwarded-for", "invalid, 192.0.2.4".parse().unwrap());
    assert_eq!(client_ip(peer, &headers, &proxies), peer);
}

#[tokio::test]
async fn login_ok_wrong_password_and_rate_limit() {
    let (state, _dir) = test_state().await;
    let app = build_router(state);

    // 成功
    let (status, cookie) = login(&app, "password123", [127, 0, 0, 2]).await;
    assert_eq!(status, StatusCode::OK);
    assert!(cookie.unwrap().starts_with("session="));

    // 错误口令 → 401
    let (status, _) = login(&app, "wrong", [127, 0, 0, 3]).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // 同一 IP 10 次错误后第 11 次 → 429
    let ip = [127, 0, 0, 4];
    for _ in 0..10 {
        let (s, _) = login(&app, "wrong", ip).await;
        assert_eq!(s, StatusCode::UNAUTHORIZED);
    }
    let (s, _) = login(&app, "wrong", ip).await;
    assert_eq!(s, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn auth_required_for_admin() {
    let (state, _dir) = test_state().await;
    let app = build_router(state);
    let (status, _) = call(&app, json_req("GET", "/api/admin/posts", None, None)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn browser_admin_writes_require_same_origin() {
    let (state, _dir) = test_state().await;
    let app = build_router(state);
    let cookie = authed_cookie(&app).await;
    for origin in [
        "https://evil.example",
        "https://sibling.example.com",
        "null",
    ] {
        let mut req = json_req("POST", "/api/admin/logout", Some(&cookie), None);
        req.headers_mut()
            .insert(header::HOST, "admin.example.com".parse().unwrap());
        req.headers_mut()
            .insert(header::ORIGIN, origin.parse().unwrap());
        assert_eq!(call(&app, req).await.0, StatusCode::FORBIDDEN);
    }
    let mut req = json_req(
        "POST",
        "/api/admin/login",
        None,
        Some(json!({ "password": "password123" })),
    );
    req.headers_mut()
        .insert("sec-fetch-site", "cross-site".parse().unwrap());
    assert_eq!(call(&app, req).await.0, StatusCode::FORBIDDEN);

    // 拒绝的 CSRF 不能删除会话，同源请求仍可正常修改。
    let mut req = json_req(
        "PUT",
        "/api/admin/settings",
        Some(&cookie),
        Some(json!({ "site_title": "same origin" })),
    );
    req.headers_mut()
        .insert(header::HOST, "admin.example.com".parse().unwrap());
    req.headers_mut()
        .insert(header::ORIGIN, "https://admin.example.com".parse().unwrap());
    assert_eq!(call(&app, req).await.0, StatusCode::OK);
}

#[tokio::test]
async fn https_session_cookie_and_logout_invalidate_session() {
    let (mut state, _dir) = test_state().await;
    state.cookie_secure = true;
    let app = build_router(state);
    let resp = app
        .clone()
        .oneshot(json_req(
            "POST",
            "/api/admin/login",
            None,
            Some(json!({ "password": "password123" })),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let set_cookie = resp.headers()[header::SET_COOKIE].to_str().unwrap();
    assert!(set_cookie.contains("; Secure"));
    let cookie = set_cookie.split(';').next().unwrap().to_owned();
    assert_eq!(
        call(
            &app,
            json_req("POST", "/api/admin/logout", Some(&cookie), None)
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(
        call(
            &app,
            json_req("GET", "/api/admin/posts", Some(&cookie), None)
        )
        .await
        .0,
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn database_authentication_errors_are_server_errors() {
    let (state, _dir) = test_state().await;
    let (token, _) = auth::create_session(&state.db, 3600).await.unwrap();
    let app = build_router(state.clone());
    state.db.close().await;
    assert_eq!(
        call(
            &app,
            json_req(
                "GET",
                "/api/admin/posts",
                Some(&format!("session={token}")),
                None
            )
        )
        .await
        .0,
        StatusCode::INTERNAL_SERVER_ERROR
    );
}
