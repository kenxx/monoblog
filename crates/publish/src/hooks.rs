//! 内置 S3 同步和用户配置的发布钩子。

use crate::PublishConfig;
use anyhow::{ensure, Context, Result};
use std::process::Stdio;
use tokio::process::Command;

async fn run_hook(mut command: Command, label: &str) -> Result<()> {
    let status = command
        .stdin(Stdio::null())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit())
        .kill_on_drop(true)
        .status()
        .await
        .with_context(|| format!("failed to start {label}"))?;
    ensure!(status.success(), "{label} failed with {status}");
    Ok(())
}

async fn configured_hook(config: &PublishConfig, script: &str, name: &str) -> Result<()> {
    let root = config.web_dir.parent().unwrap_or(&config.web_dir);
    let mut command = Command::new("bash");
    command
        .arg("-c")
        .arg(script)
        .current_dir(root)
        .env("MONOBLOG_DIST", config.web_dir.join("dist"));
    run_hook(command, name).await
}

pub(crate) async fn purge(config: &PublishConfig) -> Result<()> {
    if let Some(script) = &config.purge_cmd {
        configured_hook(config, script, "PURGE_CMD").await?;
    }
    Ok(())
}

pub(crate) async fn custom_sync_and_purge(config: &PublishConfig) -> Result<()> {
    if let Some(script) = &config.sync_cmd {
        configured_hook(config, script, "SYNC_CMD").await?;
    }
    purge(config).await
}
