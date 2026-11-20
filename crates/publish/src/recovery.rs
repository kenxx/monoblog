//! 切换前写入恢复日志；持久化的 release 回执即本地提交标记。

use crate::release::{lock_site, replace_link};
use anyhow::{bail, ensure, Context, Result};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Component, Path, PathBuf},
};

pub(crate) use monoblog_core::publication::PENDING_JOURNAL as JOURNAL;

#[derive(Debug, Deserialize, Serialize)]
enum Previous {
    Missing,
    Link(PathBuf),
    Legacy(PathBuf),
}

#[derive(Debug, Deserialize, Serialize)]
pub(crate) struct Activation {
    candidate: PathBuf,
    previous: Previous,
    previous_cache: bool,
}

fn exists(path: &Path) -> Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
    }
}

pub(crate) fn release_id(path: &Path) -> Option<&str> {
    let mut parts = path.components();
    match (parts.next(), parts.next(), parts.next()) {
        (Some(Component::Normal(parent)), Some(Component::Normal(id)), None)
            if parent == "releases" =>
        {
            id.to_str().filter(|id| id.starts_with("release-"))
        }
        _ => None,
    }
}

pub(crate) fn write_durable_json(path: &Path, data: &impl Serialize) -> Result<()> {
    let dir = path.parent().context("state file must have a parent")?;
    let tmp = tempfile::NamedTempFile::new_in(dir)?;
    serde_json::to_writer(tmp.as_file(), data)?;
    tmp.as_file().sync_all()?;
    tmp.persist(path)?;
    fs::File::open(dir)?.sync_all()?;
    Ok(())
}

fn cache_backup(web_dir: &Path, release_id: &str) -> PathBuf {
    web_dir.join(format!(".publication-cache-{release_id}"))
}

fn clear_journal(web_dir: &Path) -> Result<()> {
    fs::remove_file(web_dir.join(JOURNAL))?;
    fs::File::open(web_dir)?.sync_all()?;
    Ok(())
}

impl Activation {
    pub(crate) fn previous_release(&self) -> Option<&str> {
        match &self.previous {
            Previous::Link(path) => release_id(path),
            _ => None,
        }
    }

    pub(crate) fn begin(web_dir: &Path, release: &Path) -> Result<Self> {
        let candidate = release.strip_prefix(web_dir)?.to_owned();
        ensure!(
            release_id(&candidate).is_some(),
            "invalid candidate release path"
        );
        let dist = web_dir.join("dist");
        let previous = if exists(&dist)? {
            let meta = fs::symlink_metadata(&dist)?;
            if meta.is_symlink() {
                Previous::Link(fs::read_link(&dist)?)
            } else if meta.is_dir() {
                let id = release_id(&candidate).context("invalid candidate release path")?;
                Previous::Legacy(PathBuf::from(format!("releases/legacy-{id}")))
            } else {
                bail!("dist must be a directory or symlink; existing file was preserved");
            }
        } else {
            Previous::Missing
        };
        let cache = web_dir.join(".render-cache.json");
        // 缓存是可丢弃的派生数据，但避免中断后以新指纹复用旧页面。
        let previous_cache = cache.is_file();
        if previous_cache {
            let backup = cache_backup(
                web_dir,
                release_id(&candidate).context("invalid candidate")?,
            );
            fs::copy(&cache, &backup)?;
            fs::File::open(backup)?.sync_all()?;
        }
        let journal = Self {
            candidate,
            previous,
            previous_cache,
        };
        write_durable_json(&web_dir.join(JOURNAL), &journal)?;
        if let Previous::Legacy(path) = &journal.previous {
            fs::rename(&dist, web_dir.join(path)).context("failed to preserve legacy dist")?;
            fs::File::open(web_dir.join("releases"))?.sync_all()?;
        }
        replace_link(web_dir, &journal.candidate)?;
        Ok(journal)
    }

    fn reconcile(&self, web_dir: &Path) -> Result<()> {
        let id = release_id(&self.candidate).context("invalid journal candidate")?;
        if let Previous::Legacy(path) = &self.previous {
            ensure!(
                path == &PathBuf::from(format!("releases/legacy-{id}")),
                "invalid journal legacy path"
            );
        }
        let dist = web_dir.join("dist");
        let current_link = fs::read_link(&dist).ok();
        let receipt = web_dir.join(".release-status").join(id);
        let backup = cache_backup(web_dir, id);
        if exists(&receipt)? {
            ensure!(
                current_link.as_deref() == Some(self.candidate.as_path()),
                "committed release no longer matches dist; leave it untouched"
            );
            if exists(&backup)? {
                fs::remove_file(&backup)?;
            }
            return clear_journal(web_dir);
        }

        let changed = current_link.as_deref() == Some(self.candidate.as_path());
        let missing = !exists(&dist)?;
        match &self.previous {
            Previous::Link(previous) if changed || missing => replace_link(web_dir, previous)?,
            Previous::Link(previous) if current_link.as_ref() == Some(previous) => {}
            Previous::Legacy(backup) if web_dir.join(backup).is_dir() && (changed || missing) => {
                replace_link(web_dir, backup)?;
            }
            Previous::Legacy(backup)
                if current_link.as_ref() == Some(backup)
                    || (current_link.is_none()
                        && dist.is_dir()
                        && !web_dir.join(backup).exists()) => {}
            Previous::Missing if changed => {
                fs::remove_file(&dist)?;
                fs::File::open(web_dir)?.sync_all()?;
            }
            Previous::Missing if missing => {}
            _ => bail!("dist diverged from the publication journal; leave it untouched"),
        }
        let cache = web_dir.join(".render-cache.json");
        if self.previous_cache && exists(&backup)? {
            fs::rename(&backup, &cache)?;
            fs::File::open(web_dir)?.sync_all()?;
        } else if !self.previous_cache && cache.is_file() {
            fs::remove_file(&cache)?;
            fs::File::open(web_dir)?.sync_all()?;
        }
        // 不删除其他部署手工指向的目录；上面的检查只恢复本次候选。
        let candidate = web_dir.join(&self.candidate);
        if exists(&candidate)? {
            fs::remove_dir_all(candidate)?;
            fs::File::open(web_dir.join("releases"))?.sync_all()?;
        }
        clear_journal(web_dir)
    }
}

pub(crate) fn reconcile_locked(web_dir: &Path) -> Result<bool> {
    let journal = web_dir.join(JOURNAL);
    let bytes = match fs::read(&journal) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error.into()),
    };
    let activation: Activation =
        serde_json::from_slice(&bytes).context("invalid publication journal")?;
    activation.reconcile(web_dir)?;
    Ok(true)
}

/// 先获取与发布相同的锁，避免回退正在执行的发布。
pub fn reconcile(web_dir: &Path) -> Result<bool> {
    let _lock = lock_site(web_dir)?;
    reconcile_locked(web_dir)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn uncommitted_activation_restores_previous_site_and_cache() {
        let tmp = tempfile::tempdir().unwrap();
        let web = tmp.path();
        let old = Path::new("releases/release-old");
        let new = Path::new("releases/release-next");
        fs::create_dir_all(web.join(old)).unwrap();
        fs::create_dir(web.join(new)).unwrap();
        replace_link(web, old).unwrap();
        let cache = web.join(".render-cache.json");
        fs::write(&cache, "old cache").unwrap();

        Activation::begin(web, &web.join(new)).unwrap();
        fs::write(&cache, "candidate cache").unwrap();
        assert_eq!(fs::read_link(web.join("dist")).unwrap(), new);
        assert!(reconcile(web).unwrap());
        assert_eq!(fs::read_link(web.join("dist")).unwrap(), old);
        assert_eq!(fs::read_to_string(cache).unwrap(), "old cache");
        assert!(!web.join(new).exists());
        assert!(!reconcile(web).unwrap());
    }

    #[test]
    fn committed_candidate_survives_reconciliation_even_without_a_prior_site() {
        let tmp = tempfile::tempdir().unwrap();
        let web = tmp.path();
        let new = Path::new("releases/release-next");
        fs::create_dir_all(web.join(new)).unwrap();
        Activation::begin(web, &web.join(new)).unwrap();
        fs::create_dir(web.join(".release-status")).unwrap();
        write_durable_json(
            &web.join(".release-status/release-next"),
            &serde_json::json!({"release": "release-next"}),
        )
        .unwrap();
        assert!(reconcile(web).unwrap());
        assert_eq!(fs::read_link(web.join("dist")).unwrap(), new);
        assert!(web.join(new).is_dir());
    }
}
