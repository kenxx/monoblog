//! 公开评论提交/展示与后台审核接口。

use crate::auth::client_ip;
use crate::{
    response::{err, map_core_err},
    state::AppState,
};
use axum::{
    extract::{ConnectInfo, Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use monoblog_core::{
    comments,
    models::{CommentStatus, NewComment},
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::net::SocketAddr;

#[derive(Deserialize)]
pub(crate) struct CommentsQuery {
    status: Option<String>,
    before: Option<i64>,
    q: Option<String>,
    limit: Option<i64>,
}

#[derive(Deserialize)]
pub(crate) struct PublicCommentsQuery {
    after: Option<i64>,
    limit: Option<i64>,
}

pub(crate) async fn admin_list_comments(
    State(state): State<AppState>,
    Query(q): Query<CommentsQuery>,
) -> impl IntoResponse {
    match comments::admin_page(
        &state.db,
        q.status.as_deref(),
        q.before,
        q.q.as_deref(),
        q.limit.unwrap_or(50),
    )
    .await
    {
        Ok(page) => {
            let items: Vec<Value> = page
                .items
                .iter()
                .map(|c| {
                    json!({
                        "id": c.id,
                        "post_id": c.post_id,
                        "post_title": c.post_title,
                        "author_name": c.author_name,
                        "content": c.content,
                        "status": c.status,
                        "created_at": c.created_at,
                    })
                })
                .collect();
            (
                StatusCode::OK,
                Json(json!({ "comments": items, "next_cursor": page.next_cursor })),
            )
                .into_response()
        }
        Err(e) => map_core_err(e).into_response(),
    }
}

fn parse_moderation_action(action: &str) -> Result<CommentStatus, (StatusCode, Json<Value>)> {
    match action {
        "approve" => Ok(CommentStatus::Approved),
        "reject" => Ok(CommentStatus::Rejected),
        "spam" => Ok(CommentStatus::Spam),
        _ => Err(err(
            StatusCode::BAD_REQUEST,
            "action must be approve|reject|spam",
        )),
    }
}

pub(crate) async fn moderate_comment(
    State(state): State<AppState>,
    Path((id, action)): Path<(i64, String)>,
) -> impl IntoResponse {
    let status = match parse_moderation_action(&action) {
        Ok(s) => s,
        Err(e) => return e.into_response(),
    };
    match comments::set_comment_status(&state.db, id, status).await {
        Ok(Some(c)) => (StatusCode::OK, Json(json!(c))).into_response(),
        Ok(None) => err(StatusCode::NOT_FOUND, "comment not found").into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

#[derive(Deserialize)]
pub(crate) struct BatchInput {
    ids: Vec<i64>,
    action: String,
}

pub(crate) async fn batch_moderate(
    State(state): State<AppState>,
    Json(input): Json<BatchInput>,
) -> impl IntoResponse {
    let status = match parse_moderation_action(&input.action) {
        Ok(s) => s,
        Err(e) => return e.into_response(),
    };
    match comments::batch_set_status(&state.db, &input.ids, status).await {
        Ok(n) => (StatusCode::OK, Json(json!({ "ok": true, "updated": n }))).into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

/// 取出可评论的文章：存在、已发布、评论两级开关都开；否则 404。
async fn commentable_post(state: &AppState, slug: &str) -> Result<i64, (StatusCode, Json<Value>)> {
    match comments::commentable_post_id(&state.db, slug).await {
        Ok(Some(id)) => Ok(id),
        Ok(None) => Err(err(StatusCode::NOT_FOUND, "comments not enabled")),
        Err(error) => Err(map_core_err(error)),
    }
}

pub(crate) async fn public_list_comments(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    Query(query): Query<PublicCommentsQuery>,
) -> impl IntoResponse {
    let post_id = match commentable_post(&state, &slug).await {
        Ok(p) => p,
        Err(e) => return e.into_response(),
    };
    match comments::public_page(&state.db, post_id, query.after, query.limit.unwrap_or(50)).await {
        Ok(page) => (
            StatusCode::OK,
            Json(json!({ "comments": page.items, "next_cursor": page.next_cursor })),
        )
            .into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

#[derive(Deserialize)]
pub(crate) struct PublicCommentInput {
    author_name: String,
    author_email: Option<String>,
    content: String,
}

pub(crate) async fn public_submit_comment(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Path(slug): Path<String>,
    headers: HeaderMap,
    Json(input): Json<PublicCommentInput>,
) -> impl IntoResponse {
    let post_id = match commentable_post(&state, &slug).await {
        Ok(p) => p,
        Err(e) => return e.into_response(),
    };
    let nc = NewComment {
        author_name: input.author_name,
        author_email: input.author_email,
        content: input.content,
    };
    let ip = client_ip(addr.ip(), &headers, &state.trusted_proxies);
    match comments::submit_comment(&state.db, post_id, &nc, &ip.to_string()).await {
        Ok(_) => (
            StatusCode::CREATED,
            Json(json!({ "ok": true, "message": "已提交，审核后展示" })),
        )
            .into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}
