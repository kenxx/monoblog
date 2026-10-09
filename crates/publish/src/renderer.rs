//! 编译后 renderer 的子进程与私密缓存协议。

use crate::PublishConfig;
use anyhow::{ensure, Context, Result};
use serde::Deserialize;
use std::{fs, path::Path, process::Stdio};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWriteExt},
    process::Command,
};

const RENDER_STDOUT_MAX: usize = 64 * 1024;

fn clear_renderer_credentials(command: &mut Command) {
    for name in [
        "ADMIN_PASSWORD",
        "S3_ACCESS_KEY",
        "S3_SECRET_KEY",
        "AWS_ACCESS_KEY_ID",
        "AWS_SECRET_ACCESS_KEY",
        "AWS_SESSION_TOKEN",
        "AWS_SECURITY_TOKEN",
    ] {
        command.env_remove(name);
    }
}

#[derive(Debug, Clone, Copy, Default, Deserialize, PartialEq, Eq)]
pub struct RenderStats {
    /// HTML 页面总数。
    pub pages: u64,
    pub warnings: u64,
    /// 以下增量计数包含 HTML 和 XML 输出，旧渲染器可省略。
    #[serde(default)]
    pub rendered: u64,
    #[serde(default)]
    pub reused: u64,
    #[serde(default)]
    pub removed: u64,
}

async fn read_tail(mut stream: impl AsyncRead + Unpin) -> std::io::Result<Vec<u8>> {
    let mut tail = std::collections::VecDeque::with_capacity(RENDER_STDOUT_MAX);
    let mut buffer = [0u8; 8192];
    loop {
        let count = stream.read(&mut buffer).await?;
        if count == 0 {
            return Ok(tail.into_iter().collect());
        }
        tail.extend(&buffer[..count]);
        let excess = tail.len().saturating_sub(RENDER_STDOUT_MAX);
        tail.drain(..excess);
    }
}

pub(crate) async fn render(
    config: &PublishConfig,
    release: &Path,
    snapshot: &[u8],
    cache_out: &Path,
) -> Result<RenderStats> {
    let renderer = config.web_dir.join("build/server/render.mjs");
    let client = config.web_dir.join("build/client");
    let mut command = Command::new(&config.node_bin);
    command
        .arg(&renderer)
        .arg("--client")
        .arg(&client)
        .arg("--out")
        .arg(release)
        .arg("--cache")
        .arg(config.web_dir.join(".render-cache.json"))
        .arg("--cache-out")
        .arg(cache_out);
    let previous = config.web_dir.join("dist");
    if previous.is_dir() {
        command.arg("--previous").arg(previous);
    }
    clear_renderer_credentials(&mut command);
    let mut child = command
        .current_dir(&config.web_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .kill_on_drop(true)
        .spawn()
        .context("failed to start compiled renderer; check NODE_BIN and deployed Node runtime")?;
    let mut stdin = child.stdin.take().context("renderer stdin unavailable")?;
    let stdout = child.stdout.take().context("renderer stdout unavailable")?;
    let write_snapshot = async move {
        stdin.write_all(snapshot).await?;
        stdin.shutdown().await?;
        drop(stdin);
        Ok::<_, std::io::Error>(())
    };
    let (status, stdout, ()) = tokio::try_join!(child.wait(), read_tail(stdout), write_snapshot)
        .context("renderer process or content stream failed")?;
    ensure!(status.success(), "compiled renderer failed with {status}");
    let stdout = std::str::from_utf8(&stdout).context("renderer returned non-UTF-8 stdout")?;
    let final_line = stdout
        .lines()
        .rev()
        .find(|line| !line.trim().is_empty())
        .context("renderer did not return publication statistics")?;
    serde_json::from_str(final_line)
        .context("renderer final stdout line must be JSON {pages, warnings}")
}

pub(crate) fn validate_cache_candidate(candidate: &Path) -> Result<bool> {
    let bytes = fs::read(candidate).context("failed to read renderer cache candidate")?;
    // 兼容旧渲染器；未写候选时保留已有缓存。
    if bytes.is_empty() {
        return Ok(false);
    }
    let value: serde_json::Value =
        serde_json::from_slice(&bytes).context("renderer cache candidate must be JSON")?;
    ensure!(
        value.is_object(),
        "renderer cache candidate must be a JSON object"
    );
    Ok(true)
}

#[cfg(all(test, unix))]
mod tests;
