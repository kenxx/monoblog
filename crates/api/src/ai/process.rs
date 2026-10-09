//! 不使用 shell；密钥只写 stdin，stderr 只读取安全遥测，所有管道与生命周期都有界。

use super::{
    observation::{Observation, ObservationHandle},
    telemetry::{StderrObserver, StreamStatus},
    AiError, SAFE_ERROR,
};
use axum::{
    body::{Body, Bytes},
    http::{header, HeaderValue},
    response::{IntoResponse, Response},
};
use futures_core::Stream;
use std::{
    path::PathBuf,
    pin::Pin,
    process::Stdio,
    task::{Context, Poll},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::{Child, Command},
    sync::{mpsc, OwnedSemaphorePermit},
    task::JoinHandle,
};

const TIMEOUT: Duration = Duration::from_secs(120);
const OUTPUT_LIMIT: usize = 2 * 1024 * 1024;

struct RunningWorker {
    child: Child,
    observer: StderrObserver,
}

#[derive(Clone)]
pub(crate) struct AiWorker {
    pub(crate) node: PathBuf,
    pub(crate) script: PathBuf,
    pub(crate) timeout: Duration,
}

impl AiWorker {
    pub(crate) fn from_env() -> Self {
        let nonempty = |key| std::env::var_os(key).filter(|value| !value.is_empty());
        Self {
            node: nonempty("NODE_BIN")
                .map(PathBuf::from)
                .unwrap_or_else(|| "node".into()),
            script: nonempty("MONOBLOG_AI_WORKER")
                .map(PathBuf::from)
                .unwrap_or_else(|| crate::static_site::web_dir().join("dist-ai/worker.mjs")),
            timeout: TIMEOUT,
        }
    }

    async fn start(
        &self,
        input: &[u8],
        deadline: tokio::time::Instant,
        observation: &Observation,
    ) -> Result<RunningWorker, AiError> {
        observation.start();
        if !self.script.is_file() {
            return Err(AiError::unavailable());
        }
        let mut command = Command::new(&self.node);
        command
            .arg(&self.script)
            .env_clear()
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        // 仅保留可执行文件定位所需的 PATH；不把数据库、云存储或模型环境凭证交给 worker。
        if let Some(path) = std::env::var_os("PATH") {
            command.env("PATH", path);
        }
        let mut child = command.spawn().map_err(|_| AiError::unavailable())?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| AiError::failed_kind("worker_io"))?;
        let observer = StderrObserver::start(stderr, observation.handle());
        let mut running = RunningWorker { child, observer };
        let mut stdin = running
            .child
            .stdin
            .take()
            .ok_or_else(|| AiError::failed_kind("worker_io"))?;
        let input_deadline = deadline.min(tokio::time::Instant::now() + Duration::from_secs(10));
        tokio::time::timeout_at(input_deadline, stdin.write_all(input))
            .await
            .map_err(|_| AiError::timeout())?
            .map_err(|_| AiError::failed_kind("worker_io"))?;
        drop(stdin);
        Ok(running)
    }

    pub(crate) async fn generate(
        &self,
        input: &[u8],
        _permit: OwnedSemaphorePermit,
        observation: &Observation,
    ) -> Result<Vec<u8>, AiError> {
        let deadline = tokio::time::Instant::now() + self.timeout;
        let mut running = self.start(input, deadline, observation).await?;
        let stdout = running
            .child
            .stdout
            .take()
            .ok_or_else(|| AiError::failed_kind("worker_io"))?;
        let outcome = tokio::time::timeout_at(deadline, async {
            let mut bytes = Vec::new();
            stdout
                .take((OUTPUT_LIMIT + 1) as u64)
                .read_to_end(&mut bytes)
                .await
                .map_err(|_| AiError::failed_kind("worker_io"))?;
            if bytes.len() > OUTPUT_LIMIT {
                return Err(AiError::failed_kind("output_limit"));
            }
            let status = running
                .child
                .wait()
                .await
                .map_err(|_| AiError::failed_kind("worker_io"))?;
            running.observer.finish().await;
            if !status.success() {
                return Err(AiError::failed_kind("worker_exit"));
            }
            Ok(bytes)
        })
        .await;
        outcome.map_err(|_| AiError::timeout())?
    }

    pub(crate) async fn chat(
        &self,
        input: &[u8],
        permit: OwnedSemaphorePermit,
        mut observation: Observation,
    ) -> Result<Response, AiError> {
        let deadline = tokio::time::Instant::now() + self.timeout;
        let mut running = match self.start(input, deadline, &observation).await {
            Ok(running) => running,
            Err(error) => {
                observation.error(&error);
                return Err(error);
            }
        };
        let mut stdout = match running.child.stdout.take() {
            Some(stdout) => stdout,
            None => {
                let error = AiError::failed_kind("worker_io");
                observation.error(&error);
                return Err(error);
            }
        };
        let (sender, receiver) = mpsc::channel(8);
        let completion = observation.handle();
        let task = tokio::spawn(async move {
            let _permit = permit;
            let mut supplied_error = false;
            let work = async {
                let mut total = 0;
                let mut stream = StreamStatus::default();
                let mut buffer = [0; 8192];
                loop {
                    let count = stdout
                        .read(&mut buffer)
                        .await
                        .map_err(|_| AiError::failed_kind("worker_io"))?;
                    if count == 0 {
                        break;
                    }
                    total += count;
                    if total > OUTPUT_LIMIT {
                        return Err(AiError::failed_kind("output_limit"));
                    }
                    stream.feed(&buffer[..count]);
                    sender
                        .send(Ok(Bytes::copy_from_slice(&buffer[..count])))
                        .await
                        .map_err(|_| AiError::failed_kind("cancelled"))?;
                }
                let status = running
                    .child
                    .wait()
                    .await
                    .map_err(|_| AiError::failed_kind("worker_io"))?;
                running.observer.finish().await;
                if !status.success() {
                    return Err(AiError::failed_kind("worker_exit"));
                }
                if total == 0 || !stream.done {
                    return Err(AiError::failed_kind("incomplete_stream"));
                }
                if stream.error {
                    supplied_error = true;
                    return Err(AiError::failed_kind("upstream"));
                }
                Ok::<_, AiError>(())
            };
            let result = tokio::time::timeout_at(deadline, work)
                .await
                .unwrap_or_else(|_| Err(AiError::timeout()));
            if result.is_ok() {
                observation.defer_success();
            } else {
                observation.stream_result(&result);
                // 超时立即终止子进程；发送错误不能延长模型请求的生命周期。
                let _ = running.child.kill().await;
                drop(running.observer);
                if !supplied_error {
                    let event = serde_json::json!({"type":"error", "errorText":SAFE_ERROR});
                    let _ = sender
                        .send(Ok(Bytes::from(format!(
                            "data: {event}\n\ndata: [DONE]\n\n"
                        ))))
                        .await;
                }
            }
        });
        let stream = WorkerStream {
            receiver,
            task,
            completion,
        };
        let mut response = Body::from_stream(stream).into_response();
        response.headers_mut().insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("text/event-stream"),
        );
        response
            .headers_mut()
            .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
        response.headers_mut().insert(
            "x-vercel-ai-ui-message-stream",
            HeaderValue::from_static("v1"),
        );
        response
            .headers_mut()
            .insert("x-accel-buffering", HeaderValue::from_static("no"));
        Ok(response)
    }
}

struct WorkerStream {
    receiver: mpsc::Receiver<Result<Bytes, std::io::Error>>,
    task: JoinHandle<()>,
    completion: ObservationHandle,
}

impl Stream for WorkerStream {
    type Item = Result<Bytes, std::io::Error>;
    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let result = self.receiver.poll_recv(cx);
        if result.is_ready() && matches!(result, Poll::Ready(None)) {
            self.completion.stream_end();
        }
        result
    }
}

impl Drop for WorkerStream {
    fn drop(&mut self) {
        // 客户端取消会 abort 持有 Child 的任务；kill_on_drop 结束模型请求进程。
        self.task.abort();
        self.completion.cancel();
    }
}
