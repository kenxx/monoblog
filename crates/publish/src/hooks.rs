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

pub(crate) async fn custom_sync_and_purge(config: &PublishConfig) -> Result<()> {
    let root = config.web_dir.parent().unwrap_or(&config.web_dir);
    if let Some(sync) = &config.sync_cmd {
        let mut command = Command::new("bash");
        command
            .arg("-c")
            .arg(sync)
            .current_dir(root)
            .env("MONOBLOG_DIST", config.web_dir.join("dist"));
        run_hook(command, "SYNC_CMD").await?;
    }
    if let Some(purge) = &config.purge_cmd {
        let mut command = Command::new("bash");
        command
            .arg("-c")
            .arg(purge)
            .current_dir(root)
            .env("MONOBLOG_DIST", config.web_dir.join("dist"));
        run_hook(command, "PURGE_CMD").await?;
    }
    Ok(())
}
