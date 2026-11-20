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
use std::{fs, io::Write, path::Path};

use hooks::custom_sync_and_purge;
use release::{lock_site, retain_previous_assets, verify_release, Activation};
use renderer::{render, validate_cache_candidate};
use s3_sync::{resolve_s3_sync, sync_s3};

fn record_local_activation(
    web_dir: &Path,
    release: &Path,
    content_version: &str,
    synced_s3: bool,
) -> Result<()> {
    let dir = web_dir.join(".release-status");
    fs::create_dir_all(&dir)?;
    let id = release.file_name().context("release has no name")?;
    let mut tmp = tempfile::NamedTempFile::new_in(&dir)?;
    serde_json::to_writer(
        tmp.as_file_mut(),
        &serde_json::json!({
            "release": id.to_string_lossy(),
            "content_version": content_version,
            "activated_at": monoblog_core::utc_now_iso(),
            "s3": if synced_s3 { "sync_completed" } else { "not_configured" },
        }),
    )?;
    tmp.flush()?;
    tmp.as_file().sync_all()?;
    tmp.persist(dir.join(id))?;
    Ok(())
}

/// 发布时不会读写源码目录或触发前端/Rust 编译；输入只有一致内容快照和已编译 bundle。
pub async fn publish(config: &PublishConfig) -> Result<RenderStats> {
    eprintln!("PUBLICATION_STAGE=prepare");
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
    eprintln!("PUBLICATION_STAGE=snapshot");
    let (snapshot, content_version) = monoblog_export::versioned_snapshot_json(&pool)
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
    eprintln!("PUBLICATION_STAGE=render");
    let stats = render(&config, stage.path(), &snapshot, cache_candidate.path()).await?;
    eprintln!("PUBLICATION_STAGE=verify");
    verify_release(stage.path(), &web_dir.join("build/client"), stats)?;
    let has_cache_candidate = validate_cache_candidate(cache_candidate.path())?;
    retain_previous_assets(&web_dir.join("dist/assets"), &stage.path().join("assets"))?;
    let synced_s3 = s3_sync.is_some();
    if let Some(target) = s3_sync {
        eprintln!("PUBLICATION_STAGE=s3_sync");
        sync_s3(&config, stage.path(), &target).await?;
    }
    eprintln!("PUBLICATION_STAGE=local_activation");
    let release = stage.keep();
    let mut activation = match Activation::activate(&web_dir, &release) {
        Ok(activation) => activation,
        Err(error) => {
            let _ = fs::remove_dir_all(&release);
            return Err(error);
        }
    };
    eprintln!("PUBLICATION_STAGE=hooks");
    if let Err(error) = custom_sync_and_purge(&config).await {
        activation
            .rollback()
            .context("publication hook failed and local rollback failed")?;
        let _ = fs::remove_dir_all(&release);
        return Err(error).context(
            "publication hook failed; previous local release restored (remote sync may be partial)",
        );
    }
    eprintln!("PUBLICATION_STAGE=cache_commit");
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
    if let Err(error) = record_local_activation(&web_dir, &release, &content_version, synced_s3) {
        eprintln!("could not record local activation metadata: {error:#}");
    }
    eprintln!("activated {}", release.display());
    Ok(stats)
}

#[cfg(all(test, unix))]
mod tests;
