//! 公开站点、后台命名空间隔离与发布目录切换的 HTTP 契约。

use super::{authed_cookie, call, json_req, test_state};
use crate::{router::api_router, static_site};
use axum::{
    body::Body,
    http::{header, HeaderMap, Request, StatusCode},
    Router,
};
use std::{fs, path::Path};
use tower::ServiceExt;

fn write(path: &Path, contents: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, contents).unwrap();
}

async fn get(app: &Router, uri: &str) -> (StatusCode, HeaderMap, String) {
    let response = app
        .clone()
        .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    (status, headers, String::from_utf8(body.to_vec()).unwrap())
}

#[tokio::test]
async fn published_pages_assets_and_missing_paths_use_static_site_semantics() {
    let directory = tempfile::tempdir().unwrap();
    let web = directory.path();
    write(&web.join("dist/index.html"), "<html>home</html>");
    write(
        &web.join("dist/posts/example/index.html"),
        "<html>article</html>",
    );
    write(&web.join("dist/feed.xml"), "<rss/>");
    write(
        &web.join("dist/assets/app-hash.js"),
        "console.log('asset');",
    );
    let (state, _db) = test_state().await;
    let app = static_site::attach(api_router(state), web.to_path_buf());

    for (uri, expected) in [
        ("/", "<html>home</html>"),
        ("/posts/example/", "<html>article</html>"),
        ("/feed.xml", "<rss/>"),
    ] {
        let (status, headers, body) = get(&app, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert_eq!(body, expected);
        assert_eq!(headers[header::CACHE_CONTROL], "no-cache");
    }
    let (status, headers, _) = get(&app, "/posts/example?from=home").await;
    assert_eq!(status, StatusCode::TEMPORARY_REDIRECT);
    assert_eq!(headers[header::LOCATION], "/posts/example/?from=home");
    let (status, headers, body) = get(&app, "/assets/app-hash.js").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, "console.log('asset');");
    assert!(!headers.contains_key(header::CACHE_CONTROL));
    for uri in ["/posts/missing/", "/assets/missing.js", "/missing"] {
        let (status, _, body) = get(&app, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
        assert_ne!(body, "<html>home</html>");
    }
}

#[tokio::test]
async fn first_publication_becomes_available_without_restarting_the_router() {
    let directory = tempfile::tempdir().unwrap();
    let (state, _db) = test_state().await;
    let app = static_site::attach(api_router(state), directory.path().to_path_buf());
    let (status, headers, body) = get(&app, "/").await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert!(body.contains("网站尚未发布"));
    assert!(body.contains("href=\"/admin/\""));
    assert_eq!(headers[header::CACHE_CONTROL], "no-cache");
    assert_eq!(get(&app, "/posts/missing/").await.0, StatusCode::NOT_FOUND);
    write(
        &directory.path().join("dist/index.html"),
        "<html>first publish</html>",
    );
    assert_eq!(get(&app, "/").await.0, StatusCode::OK);
    assert_eq!(get(&app, "/").await.2, "<html>first publish</html>");
}

#[cfg(unix)]
#[tokio::test]
async fn atomic_dist_link_switch_serves_new_release_and_removes_withdrawn_pages() {
    use std::os::unix::fs::symlink;

    let directory = tempfile::tempdir().unwrap();
    let web = directory.path();
    write(&web.join("releases/first/index.html"), "<html>first</html>");
    write(
        &web.join("releases/first/posts/withdrawn/index.html"),
        "old article",
    );
    symlink("releases/first", web.join("dist")).unwrap();
    let (state, _db) = test_state().await;
    let app = static_site::attach(api_router(state), web.to_path_buf());
    assert_eq!(get(&app, "/").await.2, "<html>first</html>");
    assert_eq!(get(&app, "/posts/withdrawn/").await.0, StatusCode::OK);

    write(&web.join("releases/next/index.html"), "<html>next</html>");
    write(&web.join("releases/next/assets/new.js"), "new asset");
    symlink("releases/next", web.join(".dist-next")).unwrap();
    fs::rename(web.join(".dist-next"), web.join("dist")).unwrap();
    assert_eq!(get(&app, "/").await.2, "<html>next</html>");
    assert_eq!(get(&app, "/assets/new.js").await.2, "new asset");
    assert_eq!(
        get(&app, "/posts/withdrawn/").await.0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn api_admin_and_private_deployment_files_do_not_fall_into_public_site() {
    let directory = tempfile::tempdir().unwrap();
    let web = directory.path();
    write(&web.join("dist/index.html"), "public site");
    write(&web.join("dist/api/index.html"), "must not shadow API");
    write(
        &web.join("dist/api/admin/unknown/index.html"),
        "must not shadow API",
    );
    write(
        &web.join("dist/admin/missing/index.html"),
        "must not shadow admin",
    );
    write(&web.join("dist-admin/admin.html"), "<html>admin SPA</html>");
    write(&web.join(".render-cache.json"), "private cache");
    write(&web.join("build/server/render.mjs"), "private renderer");
    let (state, _db) = test_state().await;
    let app = static_site::attach(api_router(state), web.to_path_buf());

    for uri in ["/api", "/api/", "/api/admin/unknown/", "/api/missing"] {
        let (status, _, body) = get(&app, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
        assert!(!body.contains("must not shadow"));
    }
    for method in ["HEAD", "POST", "OPTIONS"] {
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri("/api/")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND, "{method} /api/");
    }
    assert_eq!(
        get(&app, "/api/admin/posts").await.0,
        StatusCode::UNAUTHORIZED
    );
    let cookie = authed_cookie(&app).await;
    assert_eq!(
        call(
            &app,
            json_req("GET", "/api/admin/posts", Some(&cookie), None)
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(get(&app, "/healthz").await.0, StatusCode::OK);
    let (status, headers, body) = get(&app, "/admin/missing/").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, "<html>admin SPA</html>");
    assert!(!headers.contains_key(header::CACHE_CONTROL));
    for uri in [
        "/.render-cache.json",
        "/build/server/render.mjs",
        "/%2e%2e/.render-cache.json",
    ] {
        assert_eq!(get(&app, uri).await.0, StatusCode::NOT_FOUND, "{uri}");
    }
}
