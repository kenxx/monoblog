//! 发布锁、产物验证、旧资源保留与原子激活/回滚。

use crate::RenderStats;
use anyhow::{ensure, Context, Result};
use std::{
    fs::{self, File, OpenOptions},
    path::Path,
};

pub(crate) struct SiteLock(File);

impl Drop for SiteLock {
    fn drop(&mut self) {
        // A concurrent fork may temporarily hold another reference to this
        // open file description. Unlock explicitly instead of waiting for it
        // to exec/close its inherited descriptor.
        let _ = self.0.unlock();
    }
}

pub(crate) fn lock_site(web_dir: &Path) -> Result<SiteLock> {
    ensure!(
        cfg!(unix),
        "atomic publication currently requires Unix filesystem support"
    );
    let file = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(web_dir.join(".publish.lock"))?;
    file.try_lock()
        .context("another publication is already running for this web directory")?;
    Ok(SiteLock(file))
}

fn count_html(directory: &Path) -> Result<u64> {
    let mut count = 0;
    for entry in fs::read_dir(directory)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        if kind.is_dir() {
            count += count_html(&entry.path())?;
        } else if kind.is_file() && entry.path().extension().is_some_and(|ext| ext == "html") {
            count += 1;
        }
    }
    Ok(count)
}

pub(crate) fn verify_release(release: &Path, client: &Path, stats: RenderStats) -> Result<()> {
    for name in ["index.html", "feed.xml", "sitemap.xml"] {
        ensure!(
            release.join(name).is_file(),
            "renderer output missing required file: {name}"
        );
    }
    ensure!(
        stats.pages > 0 && count_html(release)? == stats.pages,
        "renderer page count does not match generated HTML files"
    );
    verify_client_files(&client.join("assets"), &release.join("assets"))
}

fn verify_client_files(client: &Path, release: &Path) -> Result<()> {
    for entry in fs::read_dir(client)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let output = release.join(entry.file_name());
        if kind.is_dir() {
            verify_client_files(&entry.path(), &output)?;
        } else if kind.is_file() {
            ensure!(
                output.is_file(),
                "renderer did not copy compiled asset: {}",
                entry.path().display()
            );
        }
    }
    Ok(())
}

pub(crate) fn replace_link(web_dir: &Path, target: &Path) -> Result<()> {
    #[cfg(unix)]
    {
        let temp = tempfile::tempdir_in(web_dir)?;
        let link = temp.path().join("dist");
        std::os::unix::fs::symlink(target, &link)
            .context("failed to create publication symlink")?;
        fs::rename(link, web_dir.join("dist")).context("failed to atomically switch dist")?;
        File::open(web_dir)?.sync_all()?;
        Ok(())
    }
    #[cfg(not(unix))]
    {
        let _ = (web_dir, target);
        anyhow::bail!("atomic publication currently requires Unix filesystem support")
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn dropping_guard_unlocks_even_if_a_child_still_holds_an_inherited_fd() {
        let directory = tempfile::tempdir().unwrap();
        let lock = lock_site(directory.path()).unwrap();
        let inherited = lock.0.try_clone().unwrap();
        assert!(lock_site(directory.path()).is_err());
        drop(lock);
        let second_lock = lock_site(directory.path()).unwrap();
        drop(inherited);
        assert!(lock_site(directory.path()).is_err());
        drop(second_lock);
        assert!(lock_site(directory.path()).is_ok());
    }
}
