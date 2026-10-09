//! AI 调用的单次完成日志；Drop 覆盖被丢弃的请求和从未轮询的聊天任务。

use super::{telemetry::Telemetry, AiError};
use axum::http::StatusCode;
use std::{
    sync::{Arc, Mutex},
    time::Instant,
};
use tracing::{Dispatch, Span};

struct State {
    request_id: String,
    mode: &'static str,
    action: &'static str,
    provider: &'static str,
    model: String,
    started: Instant,
    start_logged: bool,
    complete: bool,
    success_pending: bool,
    telemetry: Telemetry,
}

struct Inner {
    state: Mutex<State>,
    dispatcher: Dispatch,
    parent: Span,
}

#[derive(Clone)]
pub(super) struct ObservationHandle(Arc<Inner>);

pub(crate) struct Observation {
    handle: ObservationHandle,
    drop_cancel: bool,
}

impl Observation {
    pub(crate) fn new(request_id: String, mode: &'static str, action: &'static str) -> Self {
        Self {
            handle: ObservationHandle(Arc::new(Inner {
                state: Mutex::new(State {
                    request_id,
                    mode,
                    action,
                    provider: "unknown",
                    model: String::new(),
                    started: Instant::now(),
                    start_logged: false,
                    complete: false,
                    success_pending: false,
                    telemetry: Telemetry::default(),
                }),
                dispatcher: tracing::dispatcher::get_default(Clone::clone),
                parent: Span::current(),
            })),
            drop_cancel: true,
        }
    }

    pub(crate) fn configure(&self, provider: &str, model: &str) {
        let mut state = self
            .handle
            .0
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        state.provider = match provider {
            "openai" => "openai",
            "anthropic" => "anthropic",
            "deepseek" => "deepseek",
            "openai_compatible" => "openai_compatible",
            "openrouter" => "openrouter",
            _ => "unknown",
        };
        state.model = model
            .chars()
            .filter(|value| !value.is_control())
            .take(200)
            .collect();
        self.handle.start(&mut state);
    }

    pub(super) fn handle(&self) -> ObservationHandle {
        self.handle.clone()
    }
    pub(super) fn start(&self) {
        let mut state = self
            .handle
            .0
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        self.handle.start(&mut state);
    }
    pub(super) fn defer_success(&mut self) {
        self.handle
            .0
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .success_pending = true;
        self.drop_cancel = false;
    }
    pub(crate) fn rejected(&self, status: StatusCode, kind: &'static str) {
        self.handle.finish("rejected", status.as_u16(), Some(kind));
    }
    pub(crate) fn failed(&self, status: StatusCode, kind: &'static str) {
        self.handle.finish("error", status.as_u16(), Some(kind));
    }
    pub(crate) fn success(&self, status: StatusCode) {
        self.handle.finish("success", status.as_u16(), None);
    }
    pub(crate) fn error(&self, error: &AiError) {
        self.handle.error(error, error.status.as_u16());
    }
    pub(super) fn stream_result(&self, result: &Result<(), AiError>) {
        match result {
            Ok(()) => self.success(StatusCode::OK),
            Err(error) => self.handle.error(error, 200),
        }
    }
}

impl Drop for Observation {
    fn drop(&mut self) {
        if self.drop_cancel {
            self.handle.cancel();
        }
    }
}

impl ObservationHandle {
    pub(super) fn telemetry(&self, line: &[u8]) {
        let mut state = self
            .0
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if !state.complete {
            state.telemetry.accept(line);
        }
    }

    fn start(&self, state: &mut State) {
        if state.start_logged {
            return;
        }
        state.start_logged = true;
        tracing::dispatcher::with_default(&self.0.dispatcher, || {
            let _parent = self.0.parent.enter();
            tracing::info!(target: "monoblog_ai", event = "ai_request_started", request_id = %state.request_id,
                mode = state.mode, action = state.action, provider = state.provider, model = %state.model);
        });
    }

    pub(super) fn cancel(&self) {
        self.finish("cancelled", 499, Some("cancelled"));
    }
    pub(super) fn stream_end(&self) {
        let ready = self
            .0
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .success_pending;
        if ready {
            self.finish("success", 200, None);
        }
    }

    fn error(&self, error: &AiError, status: u16) {
        let outcome = match error.kind {
            "timeout" => "timeout",
            "cancelled" => "cancelled",
            _ => "error",
        };
        self.finish(outcome, status, Some(error.kind));
    }

    fn finish(&self, outcome: &'static str, status: u16, kind: Option<&'static str>) {
        let mut state = self
            .0
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if state.complete {
            return;
        }
        self.start(&mut state);
        state.complete = true;
        let usage = state.telemetry.usage.clone().unwrap_or_default();
        let worker_error = state.telemetry.error;
        let error_kind = if matches!(outcome, "timeout" | "cancelled" | "rejected") {
            kind
        } else {
            worker_error.map(|error| error.kind.name()).or(kind)
        };
        let outcome = if outcome == "success" && worker_error.is_some() {
            "error"
        } else {
            outcome
        };
        tracing::dispatcher::with_default(&self.0.dispatcher, || {
            let _parent = self.0.parent.enter();
            macro_rules! emit {
                ($level:ident) => {{ tracing::$level!(target: "monoblog_ai", event = "ai_request_finished", request_id = %state.request_id,
                mode = state.mode, action = state.action, provider = state.provider, model = %state.model,
                elapsed_ms = state.started.elapsed().as_millis() as u64, status, outcome, error_kind,
                upstream_status = worker_error.and_then(|error| error.upstream_status),
                input_tokens = usage.input_tokens, output_tokens = usage.output_tokens, total_tokens = usage.total_tokens,
                cached_input_tokens = usage.cached_input_tokens, reasoning_tokens = usage.reasoning_tokens,
                finish_reason = usage.finish_reason.map(|reason| reason.name()), tool_calls = usage.tool_calls); }};
            }
            match outcome {
                "error" | "timeout" => emit!(error),
                "rejected" => emit!(warn),
                _ => emit!(info),
            }
        });
    }
}
