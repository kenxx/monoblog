//! 只延续上一版拥有的哈希资源；显式检查或裁剪已确认的旧本地 release。

use crate::{
    recovery::{reconcile_locked, release_id},
    release::lock_site,
};
use anyhow::{ensure, Result};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    path::{Component, Path, PathBuf},
};

#[derive(Deserialize, Serialize)]
pub(crate) struct Receipt {
    pub(crate) release: String,
    pub(crate) activated_at: String,
    pub(crate) content_version: Option<String>,
    pub(crate) publication_revision: Option<String>,
    pub(crate) s3: Option<String>,
    pub(crate) previous_release: Option<String>,
    pub(crate) remote_destination: Option<String>,
    #[serde(default)]
    pub(crate) assets: Option<Vec<PathBuf>>,
}

pub(crate) fn receipt(web: &Path, id: &str) -> Option<Receipt> {
    let data = fs::read(web.join(".release-status").join(id)).ok()?;
    serde_json::from_slice::<Receipt>(&data)
        .ok()
        .filter(|stored| stored.release == id)
}

pub(crate) fn asset_inventory(root: &Path) -> Result<Vec<PathBuf>> {
    fn walk(root: &Path, sub: &Path, paths: &mut Vec<PathBuf>) -> Result<()> {
        for entry in fs::read_dir(root.join(sub))? {
            let entry = entry?;
            let path = sub.join(entry.file_name());
            let kind = entry.file_type()?;
            if kind.is_dir() {
                walk(root, &path, paths)?;
            } else if kind.is_file() {
                paths.push(path);
            }
        }
        Ok(())
    }
    let mut paths = Vec::new();
    if root.is_dir() {
        walk(root, Path::new(""), &mut paths)?;
    }
    paths.sort();
    Ok(paths)
}

pub(crate) fn retain_previous_assets(web: &Path, candidate_assets: &Path) -> Result<()> {
    let previous = web.join("dist/assets");
    if !previous.is_dir() {
        return Ok(());
    }
    let paths = match fs::read_link(web.join("dist"))
        .ok()
        .and_then(|target| receipt(web, release_id(&target)?))
        .and_then(|record| record.assets)
    {
        Some(paths) => paths,
        // 旧 release 尚无清单；只在首次升级时沿用兼容路径。
        None => asset_inventory(&previous)?,
    };
    for path in paths {
        ensure!(
            !path.as_os_str().is_empty()
                && path
                    .components()
                    .all(|part| matches!(part, Component::Normal(_))),
            "invalid asset inventory path"
        );
        let source = previous.join(&path);
        let destination = candidate_assets.join(path);
        if destination.exists() || !fs::symlink_metadata(&source).is_ok_and(|meta| meta.is_file()) {
            continue;
        }
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent)?;
        }
        if fs::hard_link(&source, &destination).is_err() {
            fs::copy(&source, &destination)?;
            File::options()
                .write(true)
                .open(destination)?
                .set_times(fs::FileTimes::new().set_modified(source.metadata()?.modified()?))?;
        }
    }
    Ok(())
}

/// 保留最新 keep 个成功 release 和当前 dist 指向的版本；不碰无法识别的目录。
pub fn prune_releases(web: &Path, keep: usize, apply: bool) -> Result<Vec<String>> {
    ensure!(
        keep >= 2,
        "keep must be at least 2 to retain a rollback release"
    );
    let _lock = lock_site(web)?;
    if apply {
        reconcile_locked(web)?;
    } else {
        ensure!(
            !web.join(crate::recovery::JOURNAL).exists(),
            "reconcile pending publication before pruning"
        );
    }
    let dist = web.join("dist");
    let active = match fs::symlink_metadata(&dist) {
        Ok(info) if info.is_symlink() => Some(dist.canonicalize()?),
        Ok(_) => None,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(error.into()),
    };
    let releases = web.join("releases");
    let canonical_releases = releases.canonicalize().ok();
    let current_id = active.as_deref().and_then(|path| {
        (path.parent() == canonical_releases.as_deref())
            .then(|| path.file_name()?.to_str())
            .flatten()
    });
    let previous = current_id
        .and_then(|id| receipt(web, id))
        .and_then(|receipt| receipt.previous_release);
    let mut retained = Vec::new();
    if !releases.is_dir() {
        return Ok(Vec::new());
    }
    for entry in fs::read_dir(&releases)? {
        let entry = entry?;
        if !entry.file_type()?.is_dir() {
            continue;
        }
        let relative = Path::new("releases").join(entry.file_name());
        if let Some(record) = release_id(&relative).and_then(|id| receipt(web, id)) {
            retained.push((record.activated_at, record.release));
        }
    }
    retained.sort_unstable_by(|a, b| b.cmp(a));
    let obsolete = retained
        .into_iter()
        .skip(keep)
        .map(|(_, id)| id)
        .filter(|id| Some(id.as_str()) != current_id && Some(id.as_str()) != previous.as_deref())
        .collect::<Vec<_>>();
    if apply {
        for id in &obsolete {
            fs::remove_dir_all(releases.join(id))?;
            fs::remove_file(web.join(".release-status").join(id))?;
        }
    }
    Ok(obsolete)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn assets_from_two_versions_ago_are_not_carried_forward_again() {
        let temp = tempfile::tempdir().unwrap();
        let web = temp.path();
        let active = web.join("releases/release-active/assets");
        fs::create_dir_all(&active).unwrap();
        for file in ["previous.js", "ancient.js"] {
            fs::write(active.join(file), file).unwrap();
        }
        crate::release::replace_link(web, Path::new("releases/release-active")).unwrap();
        let status = web.join(".release-status");
        fs::create_dir(&status).unwrap();
        fs::write(
            status.join("release-active"),
            r#"{"release":"release-active","activated_at":"2026-01-01","assets":["previous.js"]}"#,
        )
        .unwrap();
        let destination = web.join("candidate/assets");
        retain_previous_assets(web, &destination).unwrap();
        assert!(destination.join("previous.js").is_file());
        assert!(!destination.join("ancient.js").exists());
    }

    #[test]
    fn prune_respects_dry_run_current_and_rollback() {
        let temp = tempfile::tempdir().unwrap();
        let web = temp.path();
        fs::create_dir(web.join(".release-status")).unwrap();
        for (id, date) in [
            ("active", "01"),
            ("previous", "02"),
            ("garbage", "03"),
            ("newer", "04"),
            ("latest", "05"),
        ] {
            let id = format!("release-{id}");
            fs::create_dir_all(web.join("releases").join(&id)).unwrap();
            fs::write(
                web.join(".release-status").join(&id),
                serde_json::json!({
                    "release": id,
                    "activated_at": date,
                    "previous_release": "release-previous",
                })
                .to_string(),
            )
            .unwrap();
        }
        // 运维有可能把 dist 手动设为绝对路径。
        crate::release::replace_link(web, &web.join("releases/release-active")).unwrap();
        assert_eq!(prune_releases(web, 2, false).unwrap(), ["release-garbage"]);
        assert!(web.join("releases/release-garbage").is_dir());
        assert_eq!(prune_releases(web, 2, true).unwrap(), ["release-garbage"]);
        assert!(!web.join("releases/release-garbage").exists());
        assert!(web.join("releases/release-active").is_dir());
        assert!(web.join("releases/release-previous").is_dir());
    }
}
