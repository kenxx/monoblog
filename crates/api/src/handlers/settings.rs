//! 设置白名单、参数校验与事务保存。

use crate::{
    response::{err, map_core_err},
    state::AppState,
};
use axum::{extract::State, http::StatusCode, response::IntoResponse, Json};
use monoblog_core::{article_gallery, media, settings, Error};
use serde_json::json;
use std::collections::HashMap;

/// 允许通过 API 读写的设置白名单。
const SETTINGS_WHITELIST: &[&str] = &[
    "site_title",
    "site_subtitle",
    "comments_default",
    "article_gallery_enabled",
    "article_gallery_name",
    "article_gallery_description",
    "cdn_url",
    "posts_per_page",
];

pub(crate) async fn save_settings(
    pool: &sqlx::SqlitePool,
    values: &[(&str, &str)],
) -> Result<(), Error> {
    let mut tx = pool.begin().await?;
    for &(key, value) in values {
        sqlx::query("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
            .bind(key).bind(value).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(())
}

pub(crate) async fn get_settings(State(state): State<AppState>) -> impl IntoResponse {
    match settings::get_many(&state.db, SETTINGS_WHITELIST).await {
        Ok(mut map) => {
            map.entry("article_gallery_enabled".into())
                .or_insert_with(|| "0".into());
            map.entry("article_gallery_name".into())
                .or_insert_with(|| article_gallery::DEFAULT_NAME.into());
            map.entry("article_gallery_description".into())
                .or_insert_with(|| article_gallery::DEFAULT_DESCRIPTION.into());
            (StatusCode::OK, Json(json!({ "settings": map }))).into_response()
        }
        Err(e) => map_core_err(e).into_response(),
    }
}

pub(crate) async fn put_settings(
    State(state): State<AppState>,
    Json(mut input): Json<HashMap<String, String>>,
) -> impl IntoResponse {
    for key in input.keys() {
        if !SETTINGS_WHITELIST.contains(&key.as_str()) {
            return err(StatusCode::BAD_REQUEST, format!("unknown setting: {key}")).into_response();
        }
    }
    if let Some(v) = input.get("site_title") {
        let n = v.chars().count();
        if n == 0 || n > 200 {
            return err(
                StatusCode::BAD_REQUEST,
                "site_title must be 1-200 characters",
            )
            .into_response();
        }
    }
    if let Some(v) = input.get("site_subtitle") {
        if v.chars().count() > 500 {
            return err(StatusCode::BAD_REQUEST, "site_subtitle too long").into_response();
        }
    }
    if let Some(value) = input.get_mut("article_gallery_name") {
        *value = value.trim().to_owned();
        let count = value.chars().count();
        if count == 0 || count > 200 {
            return err(
                StatusCode::BAD_REQUEST,
                "article_gallery_name must be 1-200 characters",
            )
            .into_response();
        }
    }
    if let Some(value) = input.get("article_gallery_description") {
        if value.chars().count() > 2000 {
            return err(
                StatusCode::BAD_REQUEST,
                "article_gallery_description must be at most 2000 characters",
            )
            .into_response();
        }
    }
    for key in ["comments_default", "article_gallery_enabled"] {
        if let Some(v) = input.get(key) {
            if v != "0" && v != "1" {
                return err(StatusCode::BAD_REQUEST, format!("{key} must be 0|1")).into_response();
            }
        }
    }
    if let Some(v) = input.get("cdn_url") {
        if v.chars().count() > 500 {
            return err(StatusCode::BAD_REQUEST, "cdn_url too long").into_response();
        }
        if !v.is_empty() && !media::valid_url(v) {
            return err(
                StatusCode::BAD_REQUEST,
                "cdn_url must be an HTTP(S) or safe relative URL",
            )
            .into_response();
        }
    }
    if let Some(v) = input.get("posts_per_page") {
        match v.parse::<i64>() {
            Ok(n) if (1..=100).contains(&n) => {}
            _ => {
                return err(
                    StatusCode::BAD_REQUEST,
                    "posts_per_page must be an integer 1-100",
                )
                .into_response()
            }
        }
    }
    let values: Vec<_> = input
        .iter()
        .map(|(k, v)| (k.as_str(), v.as_str()))
        .collect();
    if let Err(e) = save_settings(&state.db, &values).await {
        return map_core_err(e).into_response();
    }
    (StatusCode::OK, Json(json!({ "ok": true }))).into_response()
}
