//! 有界日志、超时和取消清理；命令参数只接收服务端生成的本地路径。

use super::PrepareError;
use axum::http::StatusCode;
use std::{process::Stdio, time::Duration};
use tokio::{
    io::{AsyncRead, AsyncReadExt},
    process::Command,
};

const OUTPUT_LIMIT: usize = 64 * 1024;

async fn read_output(mut pipe: impl AsyncRead + Unpin) -> std::io::Result<Vec<u8>> {
    let mut output = Vec::new();
    let mut buffer = [0; 8192];
    loop {
        let count = pipe.read(&mut buffer).await?;
        if count == 0 {
            return Ok(output);
        }
        let remaining = OUTPUT_LIMIT.saturating_sub(output.len());
        output.extend_from_slice(&buffer[..count.min(remaining)]);
        // 继续排空多余日志，避免子进程堵在 stdout/stderr 管道。
    }
}

#[cfg(unix)]
struct ProcessGroup(Option<u32>);

#[cfg(unix)]
impl Drop for ProcessGroup {
    fn drop(&mut self) {
        if let Some(pid) = self.0 {
            // SAFETY: 该 PID 由本次 spawn 返回，且 process_group(0) 创建独立进程组。
            unsafe {
                libc::kill(-(pid as i32), libc::SIGKILL);
            }
        }
    }
}

pub(super) async fn run(
    mut command: Command,
    tool: &str,
    timeout: Duration,
) -> Result<Vec<u8>, PrepareError> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(unix)]
    command.process_group(0);
    let mut child = command.spawn().map_err(|error| {
        if matches!(
            error.kind(),
            std::io::ErrorKind::NotFound | std::io::ErrorKind::PermissionDenied
        ) {
            PrepareError {
                status: StatusCode::SERVICE_UNAVAILABLE,
                message: format!(
                    "{tool} runtime is unavailable; install it or configure its executable path"
                ),
            }
        } else {
            PrepareError::io(error)
        }
    })?;
    #[cfg(unix)]
    let mut group = ProcessGroup(child.id());
    let stdout = child.stdout.take().expect("stdout was configured as piped");
    let stderr = child.stderr.take().expect("stderr was configured as piped");
    let result = tokio::time::timeout(timeout, async {
        tokio::try_join!(child.wait(), read_output(stdout), read_output(stderr))
    })
    .await;
    match result {
        Ok(Ok((status, stdout, stderr))) => {
            #[cfg(unix)]
            {
                group.0 = None;
            }
            if !status.success() {
                let detail = String::from_utf8_lossy(&stderr)
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ");
                return Err(PrepareError::invalid(format!(
                    "unsupported or invalid media: {tool} failed: {}",
                    detail.chars().take(600).collect::<String>()
                )));
            }
            Ok(stdout)
        }
        failed => {
            #[cfg(unix)]
            drop(group);
            let _ = child.kill().await;
            match failed {
                Err(_) => Err(PrepareError {
                    status: StatusCode::GATEWAY_TIMEOUT,
                    message: format!("{tool} media conversion timed out"),
                }),
                Ok(Err(error)) => Err(PrepareError::io(error)),
                Ok(Ok(_)) => unreachable!(),
            }
        }
    }
}
