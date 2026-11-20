//! 原生内容发布的流程编排；配置、子进程、文件系统和同步各自独立。

mod config;
mod hooks;
mod recovery;
mod release;
mod renderer;
mod retention;
mod s3_sync;

pub use config::PublishConfig;
pub use recovery::reconcile;
pub use renderer::RenderStats;
pub use retention::prune_releases;

use anyhow::{ensure, Context, Result};
use monoblog_core::db;
use std::{fs, path::Path};

use hooks::{custom_sync_and_purge, purge};
use recovery::{reconcile_locked, release_id, write_durable_json, Activation};
use release::{lock_site, verify_release};
use renderer::{render, validate_cache_candidate};
use retention::{asset_inventory, receipt, retain_previous_assets, Receipt};
use s3_sync::{resolve_s3_sync, stage_s3, switch_s3, sync_s3};

fn record_local_activation(web_dir: &Path, record: &Receipt) -> Result<()> {
    let dir = web_dir.join(".release-status");
    fs::create_dir_all(&dir)?;
    // 回执目录本身也需先持久化；回执一旦出现，发布即视为已提交。
    fs::File::open(web_dir)?.sync_all()?;
    write_durable_json(&dir.join(&record.release), record)
}

async fn promote_s3(
    config: &PublishConfig,
    target: &s3_sync::S3Sync,
    mut record: Receipt,
) -> Result<()> {
    if record.s3.as_deref() == Some("staged") {
        eprintln!("PUBLICATION_STAGE=s3_switch");
        switch_s3(config, target, &record.release).await?;
        record.s3 = Some("pointer_purge_pending".into());
        record_local_activation(&config.web_dir, &record)?;
    }
    eprintln!("PUBLICATION_STAGE=s3_purge");
    purge(config).await?;
    record.s3 = Some("pointer_updated".into());
    record_local_activation(&config.web_dir, &record)
}

/// 仅重试当前已激活版本的远端指针，不重建、不跑钩子、不触碰 site/。
pub async fn retry_s3_pointer(config: &PublishConfig) -> Result<()> {
    ensure!(
        config::nonempty_env("MONOBLOG_S3_VERSIONED").as_deref() == Some("1"),
        "versioned S3 mode is not enabled"
    );
    let _lock = lock_site(&config.web_dir)?;
    reconcile_locked(&config.web_dir)?;
    let target = fs::read_link(config.web_dir.join("dist"))?;
    let id = release_id(&target).context("no current native release")?;
    let record = receipt(&config.web_dir, id).context("current release has no receipt")?;
    ensure!(
        matches!(
            record.s3.as_deref(),
            Some("staged" | "pointer_purge_pending")
        ),
        "current release is not waiting on the S3 pointer or purge"
    );
    let pool = db::connect_existing(&config.database_url).await?;
    let target = resolve_s3_sync(config, &pool)
        .await?
        .context("S3 sync is not configured")?;
    pool.close().await;
    ensure!(
        record.remote_destination.as_ref() == Some(&target.destination()),
        "S3 destination changed since staging; a new release is required"
    );
    promote_s3(config, &target, record).await
}

/// 发布时不会读写源码目录或触发前端/Rust 编译；输入只有一致内容快照和已编译 bundle。
pub async fn publish(config: &PublishConfig) -> Result<RenderStats> {
    eprintln!("PUBLICATION_STAGE=prepare");
    let web_dir = config
        .web_dir
        .canonicalize()
        .context("publication web directory does not exist")?;
    let _site_lock = lock_site(&web_dir)?;
    reconcile_locked(&web_dir)?;
    ensure!(
        web_dir.join("build/server/render.mjs").is_file() && web_dir.join("build/client").is_dir(),
        "compiled client/renderer missing; compile the application before publishing"
    );
    let pool = db::connect_existing(&config.database_url)
        .await
        .context("failed to open publication database")?;
    let s3_sync = resolve_s3_sync(config, &pool).await?;
    eprintln!("PUBLICATION_STAGE=snapshot");
    let (snapshot, content_version, publication_revision) =
        monoblog_export::publication_snapshot(&pool)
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
    let assets = asset_inventory(&stage.path().join("assets"))?;
    retain_previous_assets(&web_dir, &stage.path().join("assets"))?;
    let remote_versioned = config::nonempty_env("MONOBLOG_S3_VERSIONED").as_deref() == Some("1");
    let release_id = stage
        .path()
        .file_name()
        .and_then(|name| name.to_str())
        .context("invalid release directory name")?
        .to_owned();
    let remote = if let Some(target) = &s3_sync {
        if remote_versioned {
            eprintln!("PUBLICATION_STAGE=s3_stage");
            stage_s3(&config, stage.path(), target, &release_id).await?;
            "staged"
        } else {
            eprintln!("PUBLICATION_STAGE=s3_sync");
            sync_s3(&config, stage.path(), target).await?;
            "sync_completed"
        }
    } else if config.sync_cmd.is_some() {
        "custom_hook"
    } else {
        "not_configured"
    };
    eprintln!("PUBLICATION_STAGE=local_activation");
    let release = stage.keep();
    let versioned_target = s3_sync.as_ref().filter(|_| remote_versioned);
    let activation = async {
        let draft = Activation::begin(&web_dir, &release)?;
        eprintln!("PUBLICATION_STAGE=hooks");
        // 传统钩子仍读取已切换 dist。版本化 S3 必须先切远端指针，再清理缓存。
        if versioned_target.is_none() {
            custom_sync_and_purge(&config)
                .await
                .context("publication hook failed (remote sync may be partial)")?;
        }
        eprintln!("PUBLICATION_STAGE=cache_commit");
        if has_cache_candidate {
            cache_candidate
                .persist(web_dir.join(".render-cache.json"))
                .map_err(|error| error.error)
                .context("renderer cache commit failed")?;
        }
        eprintln!("PUBLICATION_STAGE=receipt");
        let record = Receipt {
            release: release_id.clone(),
            activated_at: monoblog_core::utc_now_iso(),
            content_version: Some(content_version),
            publication_revision: Some(publication_revision),
            s3: Some(remote.into()),
            assets: Some(assets),
            previous_release: draft.previous_release().map(str::to_owned),
            remote_destination: s3_sync
                .as_ref()
                .filter(|_| remote_versioned)
                .map(s3_sync::S3Sync::destination),
        };
        record_local_activation(&web_dir, &record)?;
        Ok::<_, anyhow::Error>(record)
    }
    .await;
    let recovered = reconcile_locked(&web_dir);
    let record = match activation {
        Ok(record) => record,
        Err(error) => {
            recovered.context("publication failed and could not reconcile the local release")?;
            // 若日志尚未创建，切换未开始，可清理已脱离临时管理的候选。
            if !web_dir
                .join("dist")
                .canonicalize()
                .is_ok_and(|active| active == release)
                && release.exists()
            {
                let _ = fs::remove_dir_all(&release);
            }
            return Err(error);
        }
    };
    recovered.context("local release committed, but could not clear publication journal")?;
    if let Some(target) = versioned_target {
        promote_s3(&config, target, record).await?;
    }
    eprintln!("activated {}", release.display());
    Ok(stats)
}

#[cfg(all(test, unix))]
mod tests;
