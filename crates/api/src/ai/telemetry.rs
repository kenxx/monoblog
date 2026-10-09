//! Worker stderr 只接受有界白名单 NDJSON；未知内容继续排空，绝不回显或记录原文。

use serde::Deserialize;
use tokio::{
    io::{AsyncRead, AsyncReadExt},
    task::JoinHandle,
};

use super::observation::ObservationHandle;

const LINE_LIMIT: usize = 4096;
const STDERR_LIMIT: usize = 64 * 1024;
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

#[derive(Clone, Default)]
pub(super) struct Usage {
    pub(super) input_tokens: Option<u64>,
    pub(super) output_tokens: Option<u64>,
    pub(super) total_tokens: Option<u64>,
    pub(super) cached_input_tokens: Option<u64>,
    pub(super) reasoning_tokens: Option<u64>,
    pub(super) finish_reason: Option<FinishReason>,
    pub(super) tool_calls: Option<u64>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(super) enum FinishReason {
    Stop,
    Length,
    ContentFilter,
    ToolCalls,
    Error,
    Other,
}

impl FinishReason {
    pub(super) fn name(self) -> &'static str {
        match self {
            Self::Stop => "stop",
            Self::Length => "length",
            Self::ContentFilter => "content-filter",
            Self::ToolCalls => "tool-calls",
            Self::Error => "error",
            Self::Other => "other",
        }
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum ErrorKind {
    Configuration,
    RequestValidation,
    Authentication,
    Authorization,
    RateLimit,
    Upstream,
    Network,
    OutputValidation,
    Aborted,
    Internal,
}

impl ErrorKind {
    pub(super) fn name(self) -> &'static str {
        match self {
            Self::Configuration => "configuration",
            Self::RequestValidation => "request_validation",
            Self::Authentication => "authentication",
            Self::Authorization => "authorization",
            Self::RateLimit => "rate_limit",
            Self::Upstream => "upstream",
            Self::Network => "network",
            Self::OutputValidation => "output_validation",
            Self::Aborted => "aborted",
            Self::Internal => "internal",
        }
    }
}

#[derive(Clone, Copy)]
pub(super) struct WorkerError {
    pub(super) kind: ErrorKind,
    pub(super) upstream_status: Option<u16>,
}

#[derive(Deserialize)]
#[serde(tag = "event", rename_all = "snake_case", deny_unknown_fields)]
enum Event {
    Usage {
        input_tokens: Option<u64>,
        output_tokens: Option<u64>,
        total_tokens: Option<u64>,
        cached_input_tokens: Option<u64>,
        reasoning_tokens: Option<u64>,
        finish_reason: Option<FinishReason>,
        tool_calls: Option<u64>,
    },
    Error {
        kind: ErrorKind,
        upstream_status: Option<u16>,
    },
}

#[derive(Clone, Default)]
pub(super) struct Telemetry {
    pub(super) usage: Option<Usage>,
    pub(super) error: Option<WorkerError>,
}

impl Telemetry {
    pub(super) fn accept(&mut self, line: &[u8]) {
        match serde_json::from_slice::<Event>(line) {
            Ok(Event::Usage {
                input_tokens,
                output_tokens,
                total_tokens,
                cached_input_tokens,
                reasoning_tokens,
                finish_reason,
                tool_calls,
            }) => {
                let integers = [
                    input_tokens,
                    output_tokens,
                    total_tokens,
                    cached_input_tokens,
                    reasoning_tokens,
                    tool_calls,
                ];
                if self.usage.is_none()
                    && integers
                        .into_iter()
                        .flatten()
                        .all(|value| value <= MAX_SAFE_INTEGER)
                {
                    self.usage = Some(Usage {
                        input_tokens,
                        output_tokens,
                        total_tokens,
                        cached_input_tokens,
                        reasoning_tokens,
                        finish_reason,
                        tool_calls,
                    });
                }
            }
            Ok(Event::Error {
                kind,
                upstream_status,
            }) if upstream_status.is_none_or(|value| (100..=599).contains(&value)) => {
                if self.error.is_none() {
                    self.error = Some(WorkerError {
                        kind,
                        upstream_status,
                    });
                }
            }
            _ => {}
        }
    }
}

#[derive(Default)]
struct Lines {
    bytes: Vec<u8>,
    oversized: bool,
}

impl Lines {
    fn feed(&mut self, bytes: &[u8], mut accept: impl FnMut(&[u8])) {
        for &byte in bytes {
            if byte == b'\n' {
                if !self.oversized {
                    accept(&self.bytes);
                }
                self.bytes.clear();
                self.oversized = false;
            } else if !self.oversized {
                if self.bytes.len() < LINE_LIMIT {
                    self.bytes.push(byte);
                } else {
                    self.bytes.clear();
                    self.oversized = true;
                }
            }
        }
    }
    fn finish(&self, accept: impl FnOnce(&[u8])) {
        if !self.oversized && !self.bytes.is_empty() {
            accept(&self.bytes);
        }
    }
}

pub(super) struct StderrObserver(Option<JoinHandle<()>>);

impl StderrObserver {
    pub(super) fn start(
        mut pipe: impl AsyncRead + Unpin + Send + 'static,
        observation: ObservationHandle,
    ) -> Self {
        Self(Some(tokio::spawn(async move {
            let mut buffer = [0; 8192];
            let mut lines = Lines::default();
            let mut accepted = 0usize;
            loop {
                let count = match pipe.read(&mut buffer).await {
                    Ok(0) | Err(_) => break,
                    Ok(count) => count,
                };
                let remaining = STDERR_LIMIT.saturating_sub(accepted);
                let inspected = count.min(remaining);
                lines.feed(&buffer[..inspected], |line| observation.telemetry(line));
                accepted += inspected;
                // 超额后仍排空管道，避免 worker 阻塞；被截断的末行也不再尝试解析。
                if accepted == STDERR_LIMIT {
                    lines.bytes.clear();
                    lines.oversized = true;
                }
            }
            lines.finish(|line| observation.telemetry(line));
        })))
    }

    pub(super) async fn finish(&mut self) {
        if let Some(task) = self.0.as_mut() {
            let _ = task.await;
        }
        self.0 = None;
    }
}

impl Drop for StderrObserver {
    fn drop(&mut self) {
        if let Some(task) = &self.0 {
            task.abort();
        }
    }
}

#[derive(Default)]
pub(super) struct StreamStatus {
    lines: Lines,
    pub(super) done: bool,
    pub(super) error: bool,
}

impl StreamStatus {
    pub(super) fn feed(&mut self, bytes: &[u8]) {
        let (done, error) = (&mut self.done, &mut self.error);
        self.lines.feed(bytes, |line| {
            let Some(data) = line.strip_prefix(b"data: ") else {
                return;
            };
            let data = data.strip_suffix(b"\r").unwrap_or(data);
            if data == b"[DONE]" {
                *done = true;
            } else if serde_json::from_slice::<serde_json::Value>(data)
                .ok()
                .is_some_and(|event| {
                    event.get("type").and_then(serde_json::Value::as_str) == Some("error")
                })
            {
                *error = true;
            }
        });
    }
}
