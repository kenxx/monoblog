//! 装配公开/后台 API 路由与中间件；静态站点由 static_site 托管。

use crate::{
    auth,
    handlers::{
        ai, albums, article_gallery, articles, comments, media, settings, slug, storage, taxonomy,
    },
    local_media, logging, media_prepare,
    publishing::handlers as publishing,
    state::AppState,
    static_site,
};
use axum::{
    extract::{DefaultBodyLimit, State},
    http::{header, Method, StatusCode},
    middleware,
    response::IntoResponse,
    routing::{any, get, post, put},
    Json, Router,
};
use serde_json::json;
use tower_http::cors::{Any, CorsLayer};

async fn healthz() -> impl IntoResponse {
    (StatusCode::OK, Json(json!({ "ok": true })))
}

async fn readyz(State(state): State<AppState>) -> impl IntoResponse {
    let ok = tokio::time::timeout(std::time::Duration::from_secs(2), async {
        sqlx::query_scalar::<_, i64>("SELECT 1")
            .fetch_one(&state.db)
            .await
            .ok()
            == Some(1)
            && static_site::publish_inputs_ready(&state.web_dir).await
    })
    .await
    .unwrap_or(false);
    let status = if ok {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    };
    (status, Json(json!({ "ok": ok })))
}

fn admin_router(state: &AppState) -> Router<AppState> {
    Router::new()
        .route(
            "/ai/settings",
            get(ai::get_settings)
                .put(ai::put_settings)
                .layer(DefaultBodyLimit::max(16 * 1024)),
        )
        .route(
            "/ai/generate",
            post(ai::generate).layer(DefaultBodyLimit::max(crate::ai::MAX_BODY_BYTES)),
        )
        .route(
            "/ai/chat",
            post(ai::chat).layer(DefaultBodyLimit::max(crate::ai::MAX_BODY_BYTES)),
        )
        .route(
            "/slug",
            post(slug::preview).layer(DefaultBodyLimit::max(slug::MAX_PREVIEW_BODY_BYTES)),
        )
        .route(
            "/posts",
            get(articles::list_posts).post(articles::create_post),
        )
        .route(
            "/posts/{id}",
            get(articles::get_post)
                .put(articles::update_post)
                .delete(articles::delete_post),
        )
        .route("/posts/{id}/publish", post(articles::publish_post))
        .route("/posts/{id}/unpublish", post(articles::unpublish_post))
        .route("/pages", get(articles::list_pages))
        .route("/pages/reorder", post(articles::reorder_pages))
        .route(
            "/article-gallery",
            get(article_gallery::get_article_gallery),
        )
        .route(
            "/categories",
            get(taxonomy::list_categories).post(taxonomy::create_category),
        )
        .route(
            "/categories/{id}",
            put(taxonomy::update_category).delete(taxonomy::delete_category),
        )
        .route("/tags", get(taxonomy::list_tags).post(taxonomy::create_tag))
        .route("/tags/merge", post(taxonomy::merge_tags))
        .route(
            "/tags/{id}",
            put(taxonomy::update_tag).delete(taxonomy::delete_tag),
        )
        .route("/media/sign", post(media::media_sign))
        .route("/media/complete", post(media::media_complete))
        .route(
            "/media/prepare/{kind}",
            post(media_prepare::prepare)
                .layer(DefaultBodyLimit::max(local_media::MAX_UPLOAD_BYTES)),
        )
        .route(
            "/media/local/{*key}",
            put(local_media::upload).layer(DefaultBodyLimit::max(local_media::MAX_UPLOAD_BYTES)),
        )
        .route(
            "/albums",
            get(albums::list_albums).post(albums::create_album),
        )
        .route(
            "/albums/{id}",
            put(albums::update_album).delete(albums::delete_album),
        )
        .route(
            "/albums/{id}/photos",
            get(albums::list_album_photos).post(albums::create_album_photo),
        )
        .route("/albums/{id}/cover", post(albums::set_album_cover))
        .route(
            "/photos/{id}",
            put(albums::update_photo).delete(albums::delete_photo),
        )
        .route("/comments", get(comments::admin_list_comments))
        .route("/comments/batch", post(comments::batch_moderate))
        .route("/comments/{id}/{action}", post(comments::moderate_comment))
        .route(
            "/settings",
            get(settings::get_settings).put(settings::put_settings),
        )
        .route(
            "/storage",
            get(storage::get_storage).put(storage::put_storage),
        )
        .route("/build", post(publishing::build_site))
        .route("/builds", get(publishing::list_builds))
        .route("/logout", post(auth::logout))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            auth::require_auth,
        ))
        .layer(middleware::from_fn(auth::require_same_origin))
}

pub(crate) fn build_router(state: AppState) -> Router {
    let web_dir = state.web_dir.as_ref().clone();
    static_site::attach(api_router(state), web_dir)
}

async fn api_not_found() -> impl IntoResponse {
    (StatusCode::NOT_FOUND, Json(json!({ "error": "not found" })))
}

/// API 命名空间拥有独立的 404，未知接口不能落入公开静态目录。
pub(crate) fn api_router(state: AppState) -> Router {
    let admin = admin_router(&state);
    let public = Router::new()
        .route(
            "/posts/{slug}/comments",
            get(comments::public_list_comments).post(comments::public_submit_comment),
        )
        .layer(
            CorsLayer::new()
                .allow_origin(Any)
                .allow_methods([Method::GET, Method::POST, Method::OPTIONS])
                .allow_headers([header::CONTENT_TYPE]),
        );
    let api = Router::new()
        .route(
            "/admin/login",
            post(auth::login).layer(middleware::from_fn(auth::require_same_origin)),
        )
        .nest("/public", public)
        .nest("/admin", admin)
        .fallback(api_not_found);
    Router::new()
        .route("/healthz", get(healthz))
        .route("/readyz", get(readyz))
        .nest_service(
            "/uploads",
            local_media::service(state.media_root.as_ref().clone()),
        )
        // nest 的根 fallback 匹配 /api，通配部分不匹配空路径；显式保留 /api/。
        .route("/api/", any(api_not_found))
        .nest("/api", api)
        .layer(middleware::from_fn(logging::request))
        .with_state(state)
}
