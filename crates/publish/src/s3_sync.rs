//! 数据库存储设置决定是否同步；凭证仅进入 AWS 子进程，不进入 renderer 或日志。

use crate::{config::nonempty_env, PublishConfig};
use anyhow::{ensure, Context, Result};
use monoblog_core::{s3::S3Config, storage};
use std::{ffi::OsStr, path::Path, process::Stdio};
use tokio::process::Command;

pub(crate) enum S3Sync {
    Legacy(String),
    Managed(S3Config),
}

impl S3Sync {
    pub(crate) fn destination(&self) -> String {
        let (bucket, region, endpoint) = match self {
            Self::Legacy(bucket) => (
                bucket.as_str(),
                nonempty_env("S3_REGION").unwrap_or_default(),
                nonempty_env("S3_ENDPOINT").unwrap_or_default(),
            ),
            Self::Managed(s3) => (
                s3.bucket.as_str(),
                s3.region.clone(),
                s3.endpoint.clone().unwrap_or_default(),
            ),
        };
        monoblog_core::publication::remote_destination_fingerprint([bucket, &region, &endpoint])
    }
}

pub(crate) async fn resolve_s3_sync(
    config: &PublishConfig,
    pool: &sqlx::SqlitePool,
) -> Result<Option<S3Sync>> {
    if config.sync_cmd.is_some() {
        return Ok(None);
    }
    let saved = storage::load_saved(pool)
        .await
        .context("failed to read stored S3 configuration")?;
    match saved {
        Some(saved) if saved.enabled && saved.sync_site => {
            Ok(Some(S3Sync::Managed(saved.to_config()?)))
        }
        Some(_) => Ok(None),
        None => Ok(config.s3_bucket.clone().map(S3Sync::Legacy)),
    }
}

fn bucket_name(target: &S3Sync) -> &str {
    match target {
        S3Sync::Legacy(bucket) => bucket,
        S3Sync::Managed(s3) => &s3.bucket,
    }
}

fn s3_command(program: &OsStr, config: &PublishConfig, source: &Path, target: &S3Sync) -> Command {
    let mut command = Command::new(program);
    command
        .args(["s3", "sync"])
        .arg(source)
        .arg(format!("s3://{}/site/", bucket_name(target)))
        .arg("--delete");
    configure_command(command, config, target)
}

fn configure_command(mut command: Command, config: &PublishConfig, target: &S3Sync) -> Command {
    match target {
        S3Sync::Managed(s3) => {
            command
                .arg("--region")
                .arg(&s3.region)
                .env("AWS_ACCESS_KEY_ID", &s3.access_key)
                .env("AWS_SECRET_ACCESS_KEY", &s3.secret_key)
                .env("AWS_IGNORE_CONFIGURED_ENDPOINT_URLS", "true");
            // 后台配置整体优先，不能混入旧 shell 的临时令牌、profile 或 endpoint。
            for name in [
                "AWS_SESSION_TOKEN",
                "AWS_SECURITY_TOKEN",
                "AWS_PROFILE",
                "AWS_DEFAULT_PROFILE",
                "AWS_ENDPOINT_URL",
                "AWS_ENDPOINT_URL_S3",
            ] {
                command.env_remove(name);
            }
            if let Some(endpoint) = &s3.endpoint {
                command.arg("--endpoint-url").arg(endpoint);
            }
        }
        S3Sync::Legacy(_) => {
            if let Some(endpoint) = nonempty_env("S3_ENDPOINT") {
                command.arg("--endpoint-url").arg(endpoint);
            }
            if let Some(region) = nonempty_env("S3_REGION") {
                command.arg("--region").arg(region);
            }
            if nonempty_env("AWS_ACCESS_KEY_ID").is_none() {
                if let Some(key) = nonempty_env("S3_ACCESS_KEY") {
                    command.env("AWS_ACCESS_KEY_ID", key);
                }
            }
            if nonempty_env("AWS_SECRET_ACCESS_KEY").is_none() {
                if let Some(key) = nonempty_env("S3_SECRET_KEY") {
                    command.env("AWS_SECRET_ACCESS_KEY", key);
                }
            }
        }
    }
    command.current_dir(config.web_dir.parent().unwrap_or(&config.web_dir));
    command
}

async fn execute(mut command: Command) -> Result<()> {
    // 对象存储错误有可能携带凭证；不把第三方进程输出保存到后台发布日志。
    let status = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .status()
        .await
        .context("failed to start S3 sync; install AWS CLI on the server")?;
    ensure!(
        status.success(),
        "S3 sync failed with {status}; check bucket, endpoint, credentials and write permissions"
    );
    Ok(())
}

pub(crate) async fn sync_s3(config: &PublishConfig, source: &Path, target: &S3Sync) -> Result<()> {
    execute(s3_command(OsStr::new("aws"), config, source, target)).await
}

fn versioned_stage_command(
    program: &OsStr,
    config: &PublishConfig,
    source: &Path,
    target: &S3Sync,
    release: &str,
) -> Command {
    let mut command = Command::new(program);
    command.args(["s3", "sync"]).arg(source).arg(format!(
        "s3://{}/site-releases/{release}/",
        bucket_name(target)
    ));
    configure_command(command, config, target)
}

pub(crate) async fn stage_s3(
    config: &PublishConfig,
    candidate: &Path,
    target: &S3Sync,
    release: &str,
) -> Result<()> {
    execute(versioned_stage_command(
        OsStr::new("aws"),
        config,
        candidate,
        target,
        release,
    ))
    .await
}

fn versioned_pointer_command(
    program: &OsStr,
    config: &PublishConfig,
    source: &Path,
    target: &S3Sync,
) -> Command {
    let mut command = Command::new(program);
    command
        .args(["s3", "cp"])
        .arg(source)
        .arg(format!("s3://{}/site-current.json", bucket_name(target)))
        .args([
            "--content-type",
            "application/json",
            "--cache-control",
            "no-cache",
        ]);
    configure_command(command, config, target)
}

pub(crate) async fn switch_s3(
    config: &PublishConfig,
    target: &S3Sync,
    release: &str,
) -> Result<()> {
    let manifest = tempfile::NamedTempFile::new_in(&config.web_dir)?;
    serde_json::to_writer(
        manifest.as_file(),
        &serde_json::json!({
            "release": release,
            "prefix": format!("site-releases/{release}/"),
        }),
    )?;
    execute(versioned_pointer_command(
        OsStr::new("aws"),
        config,
        manifest.path(),
        target,
    ))
    .await
}

#[cfg(all(test, unix))]
mod tests;
