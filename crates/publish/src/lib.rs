//! 原生内容发布的流程编排；配置、子进程、文件系统和同步各自独立。

mod config;
mod hooks;
mod release;
mod renderer;
mod s3_sync;

pub use config::PublishConfig;
pub use renderer::RenderStats;

use anyhow::{ensure, Context, Result};
use monoblog_core::db;
use std::fs;

use hooks::custom_sync_and_purge;
use release::{lock_site, retain_previous_assets, verify_release, Activation};
use renderer::{render, validate_cache_candidate};
use s3_sync::{resolve_s3_sync, sync_s3};

/// 发布时不会读写源码目录或触发前端/Rust 编译；输入只有一致内容快照和已编译 bundle。
pub async fn publish(config: &PublishConfig) -> Result<RenderStats> {
    let web_dir = config
        .web_dir
        .canonicalize()
        .context("publication web directory does not exist")?;
    ensure!(
        web_dir.join("build/server/render.mjs").is_file() && web_dir.join("build/client").is_dir(),
        "compiled client/renderer missing; compile the application before publishing"
    );
    let _site_lock = lock_site(&web_dir)?;
    let pool = db::connect_existing(&config.database_url)
        .await
        .context("failed to open publication database")?;
    let s3_sync = resolve_s3_sync(config, &pool).await?;
    let snapshot = monoblog_export::snapshot_json(&pool)
        .await
        .context("failed to read consistent publication snapshot")?;
    pool.close().await;
    let releases = web_dir.join("releases");
    fs::create_dir_all(&releases)?;
    let stage = tempfile::Builder::new()
        .prefix("release-")
        .tempdir_in(&releases)?;
    // 候选缓存只位于私密部署目录，不进入可公开访问的 release。
    let cache_candidate = tempfile::Builder::new()
        .prefix(".render-cache-next-")
        .tempfile_in(&web_dir)?;
    let mut config = config.clone();
    config.web_dir = web_dir.clone();
    eprintln!(
        "rendering consistent content snapshot into {}",
        stage.path().display()
    );
    let stats = render(&config, stage.path(), &snapshot, cache_candidate.path()).await?;
    verify_release(stage.path(), &web_dir.join("build/client"), stats)?;
    let has_cache_candidate = validate_cache_candidate(cache_candidate.path())?;
    retain_previous_assets(&web_dir.join("dist/assets"), &stage.path().join("assets"))?;
    if let Some(target) = s3_sync {
        sync_s3(&config, stage.path(), &target).await?;
    }
    let release = stage.keep();
    let mut activation = match Activation::activate(&web_dir, &release) {
        Ok(activation) => activation,
        Err(error) => {
            let _ = fs::remove_dir_all(&release);
            return Err(error);
        }
    };
    if let Err(error) = custom_sync_and_purge(&config).await {
        activation
            .rollback()
            .context("publication hook failed and local rollback failed")?;
        let _ = fs::remove_dir_all(&release);
        return Err(error).context(
            "publication hook failed; previous local release restored (remote sync may be partial)",
        );
    }
    if has_cache_candidate {
        if let Err(error) = cache_candidate.persist(web_dir.join(".render-cache.json")) {
            activation
                .rollback()
                .context("renderer cache commit failed and local rollback failed")?;
            let _ = fs::remove_dir_all(&release);
            return Err(error.error).context(
                "renderer cache commit failed; previous local release and cache preserved",
            );
        }
    }
    activation.commit();
    eprintln!("activated {}", release.display());
    Ok(stats)
}

#[cfg(all(test, unix))]
mod tests;
