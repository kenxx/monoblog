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
    models::{CommentStatus, NewComment, Post, PostStatus},
    posts,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::net::SocketAddr;

#[derive(Deserialize)]
pub(crate) struct CommentsQuery {
    status: Option<String>,
}

pub(crate) async fn admin_list_comments(
    State(state): State<AppState>,
    Query(q): Query<CommentsQuery>,
) -> impl IntoResponse {
    match comments::list_comments(&state.db, q.status.as_deref()).await {
        Ok(rows) => {
            let items: Vec<Value> = rows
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
            (StatusCode::OK, Json(json!({ "comments": items }))).into_response()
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
async fn commentable_post(state: &AppState, slug: &str) -> Result<Post, (StatusCode, Json<Value>)> {
    let post = match posts::get_post_by_slug(&state.db, slug).await {
        Ok(Some(p)) => p,
        Ok(None) => return Err(err(StatusCode::NOT_FOUND, "post not found")),
        Err(e) => return Err(map_core_err(e)),
    };
    if post.status_enum() != Some(PostStatus::Published) {
        return Err(err(StatusCode::NOT_FOUND, "post not found"));
    }
    match posts::comments_effective(&state.db, &post).await {
        Ok(true) => Ok(post),
        Ok(false) => Err(err(StatusCode::NOT_FOUND, "comments not enabled")),
        Err(e) => Err(map_core_err(e)),
    }
}

pub(crate) async fn public_list_comments(
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> impl IntoResponse {
    let post = match commentable_post(&state, &slug).await {
        Ok(p) => p,
        Err(e) => return e.into_response(),
    };
    match comments::list_approved_comments(&state.db, post.id).await {
        Ok(items) => (StatusCode::OK, Json(json!({ "comments": items }))).into_response(),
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
    let post = match commentable_post(&state, &slug).await {
        Ok(p) => p,
        Err(e) => return e.into_response(),
    };
    let nc = NewComment {
        author_name: input.author_name,
        author_email: input.author_email,
        content: input.content,
    };
    let ip = client_ip(addr.ip(), &headers, &state.trusted_proxies);
    match comments::submit_comment(&state.db, post.id, &nc, &ip.to_string()).await {
        Ok(_) => (
            StatusCode::CREATED,
            Json(json!({ "ok": true, "message": "已提交，审核后展示" })),
        )
            .into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}
