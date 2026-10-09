//! 后台 AI 配置与写作辅助；所有接口沿用认证和同源保护。

use crate::{
    ai::{
        observation::Observation,
        protocol::{ChatRequest, GenerateRequest, GenerateResponse},
        AiError, MAX_BODY_BYTES,
    },
    logging::RequestId,
    response::{err, map_core_err},
    state::AppState,
};
use axum::{
    extract::{rejection::JsonRejection, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    Extension, Json,
};
use monoblog_core::{
    ai::{self, AiSettingsInput},
    categories, tags,
};
use serde::Serialize;
use serde_json::json;
use tokio::sync::OwnedSemaphorePermit;

pub(crate) async fn get_settings(State(state): State<AppState>) -> Response {
    match ai::get(&state.db).await {
        Ok(view) => Json(view).into_response(),
        Err(error) => map_core_err(error).into_response(),
    }
}

pub(crate) async fn put_settings(
    State(state): State<AppState>,
    Json(input): Json<AiSettingsInput>,
) -> Response {
    match ai::save(&state.db, &input).await {
        Ok(view) => Json(view).into_response(),
        Err(error) => map_core_err(error).into_response(),
    }
}

async fn envelope(
    state: &AppState,
    mode: &str,
    request: &impl Serialize,
    observation: &Observation,
) -> Result<(Vec<u8>, OwnedSemaphorePermit), Response> {
    let config = ai::load(&state.db).await.map_err(|error| {
        let kind = if matches!(
            error,
            monoblog_core::Error::Db(_) | monoblog_core::Error::Migrate(_)
        ) {
            "database"
        } else {
            "configuration"
        };
        let response = map_core_err(error).into_response();
        if kind == "configuration" {
            observation.rejected(response.status(), kind);
        } else {
            observation.failed(response.status(), kind);
        }
        response
    })?;
    let worker_config = config.worker_config();
    // 只读配置中两个固定的身份字段；绝不把整个配置或密钥交给日志。
    observation.configure(
        worker_config["provider"].as_str().unwrap_or("unknown"),
        worker_config["model"].as_str().unwrap_or(""),
    );
    if !config.enabled {
        observation.rejected(StatusCode::SERVICE_UNAVAILABLE, "configuration");
        return Err(err(
            StatusCode::SERVICE_UNAVAILABLE,
            "请先在系统设置中启用 AI 并配置模型。",
        )
        .into_response());
    }
    let permit = state.ai_work.clone().try_acquire_owned().map_err(|_| {
        observation.rejected(StatusCode::TOO_MANY_REQUESTS, "busy");
        err(
            StatusCode::TOO_MANY_REQUESTS,
            "AI 正在处理其他请求，请稍后重试。",
        )
        .into_response()
    })?;
    let (categories, tags) = tokio::try_join!(
        categories::list_categories(&state.db),
        tags::list_tags(&state.db)
    )
    .map_err(|error| {
        let response = map_core_err(error).into_response();
        observation.failed(response.status(), "database");
        response
    })?;
    let payload = json!({"mode":mode, "config":worker_config, "request":request,
        "categories":categories.into_iter().take(1000).collect::<Vec<_>>(),
        "tags":tags.into_iter().take(1000).collect::<Vec<_>>()});
    let input = serde_json::to_vec(&payload).map_err(|_| {
        let error = AiError::failed_kind("serialization");
        observation.error(&error);
        error.into_response()
    })?;
    if input.len() > MAX_BODY_BYTES {
        observation.rejected(StatusCode::BAD_REQUEST, "request_validation");
        return Err(err(
            StatusCode::BAD_REQUEST,
            "AI 请求内容和分类标签清单过大，请缩短内容后重试。",
        )
        .into_response());
    }
    Ok((input, permit))
}

pub(crate) async fn generate(
    State(state): State<AppState>,
    Extension(request_id): Extension<RequestId>,
    request: Result<Json<GenerateRequest>, JsonRejection>,
) -> Response {
    let action = request
        .as_ref()
        .map(|request| request.0.action.name())
        .unwrap_or("unknown");
    let observation = Observation::new(request_id.0, "generate", action);
    let request = match request {
        Ok(Json(request)) => request,
        Err(error) => {
            observation.rejected(error.status(), "request_validation");
            return error.into_response();
        }
    };
    if let Err(error) = request.validate() {
        observation.rejected(StatusCode::BAD_REQUEST, "request_validation");
        return map_core_err(error).into_response();
    }
    let (input, permit) = match envelope(&state, "generate", &request, &observation).await {
        Ok(input) => input,
        Err(response) => return response,
    };
    match state
        .ai_worker
        .generate(&input, permit, &observation)
        .await
        .and_then(|bytes| GenerateResponse::parse(&bytes, &request))
    {
        Ok(response) => {
            observation.success(StatusCode::OK);
            Json(response).into_response()
        }
        Err(error) => {
            observation.error(&error);
            error.into_response()
        }
    }
}

pub(crate) async fn chat(
    State(state): State<AppState>,
    Extension(request_id): Extension<RequestId>,
    request: Result<Json<ChatRequest>, JsonRejection>,
) -> Response {
    let observation = Observation::new(request_id.0, "chat", "chat");
    let request = match request {
        Ok(Json(request)) => request,
        Err(error) => {
            observation.rejected(error.status(), "request_validation");
            return error.into_response();
        }
    };
    if let Err(error) = request.validate() {
        observation.rejected(StatusCode::BAD_REQUEST, "request_validation");
        return map_core_err(error).into_response();
    }
    let (input, permit) = match envelope(&state, "chat", &request, &observation).await {
        Ok(input) => input,
        Err(response) => return response,
    };
    match state.ai_worker.chat(&input, permit, observation).await {
        Ok(response) => response,
        Err(error) => error.into_response(),
    }
}
