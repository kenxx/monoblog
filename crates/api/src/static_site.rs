//! 部署目录解析与公开站点/后台 SPA 托管；保留 dist 路径以实时读取发布切换。

use axum::{
    extract::Request,
    http::{header, HeaderValue, StatusCode},
    middleware::{self, Next},
    response::{Html, IntoResponse, Response},
    Router,
};
use std::path::{Path, PathBuf};
use tower_http::services::{ServeDir, ServeFile};

/// 候选顺序与原生发布器一致；显式部署目录即使尚不存在也保留。
pub(crate) fn web_dir() -> PathBuf {
    if let Ok(value) = std::env::var("MONOBLOG_WEB_DIR") {
        if !value.trim().is_empty() {
            return PathBuf::from(value);
        }
    }
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.extend([dir.join("web"), dir.join("../web"), dir.join("../../web")]);
        }
    }
    candidates.push(PathBuf::from("web"));
    candidates
        .into_iter()
        .find(|path| path.is_dir())
        .unwrap_or_else(|| PathBuf::from("web"))
}

/// 允许尚未首次发布的部署就绪，但未交付编译产物时返回不可用。
pub(crate) async fn publish_inputs_ready(web: &Path) -> bool {
    for path in [
        "dist-admin/admin.html",
        "build/server/render.mjs",
        "build/client/.vite/manifest.json",
    ] {
        let Ok(meta) = tokio::fs::metadata(web.join(path)).await else {
            return false;
        };
        if !meta.is_file() || meta.len() == 0 {
            return false;
        }
    }
    true
}

async fn public_not_found(req: Request) -> Response {
    if req.uri().path() == "/" {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Html("<!doctype html><html lang=\"zh-CN\"><meta charset=\"utf-8\"><title>网站尚未发布</title><p>网站尚未发布</p><a href=\"/admin/\">进入后台</a></html>"),
        )
            .into_response();
    }
    StatusCode::NOT_FOUND.into_response()
}

async fn revalidate_pages(req: Request, next: Next) -> Response {
    let mut response = next.run(req).await;
    let is_page = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| {
            [
                "text/html",
                "text/xml",
                "application/xml",
                "application/rss+xml",
            ]
            .iter()
            .any(|mime| value.starts_with(mime))
        });
    if is_page {
        response
            .headers_mut()
            .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    }
    response
}

/// 只公开 dist 与 dist-admin；不存在时仍注册，首次发布无需重启 API。
pub(crate) fn attach(app: Router, web_dir: PathBuf) -> Router {
    let admin = web_dir.join("dist-admin");
    let dist = web_dir.join("dist");
    // 不 canonicalize dist：ServeDir 每请求打开它，原子切换链接后立即使用新 release。
    let public = Router::new()
        .fallback_service(ServeDir::new(&dist).fallback(Router::new().fallback(public_not_found)))
        .layer(middleware::from_fn(revalidate_pages));
    let admin_service = ServeDir::new(&admin).fallback(ServeFile::new(admin.join("admin.html")));
    tracing::info!(event = "static_site_ready", public_dir = %dist.display(), admin_dir = %admin.display(), "static sites configured");
    app.nest_service("/admin", admin_service)
        .fallback_service(public)
}
