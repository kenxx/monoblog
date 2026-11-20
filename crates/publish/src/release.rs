//! 发布锁、产物验证、旧资源保留与原子激活/回滚。

use crate::RenderStats;
use anyhow::{ensure, Context, Result};
use std::{
    fs::{self, File, OpenOptions},
    path::Path,
};

pub(crate) fn lock_site(web_dir: &Path) -> Result<File> {
    let file = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(web_dir.join(".publish.lock"))?;
    #[cfg(unix)]
    {
        use std::os::fd::AsRawFd;
        // SAFETY: file 的 fd 在返回的 File 生命周期内有效，非阻塞独占锁随进程退出自动释放。
        let result = unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
        if result != 0 {
            return Err(std::io::Error::last_os_error())
                .context("another publication is already running for this web directory");
        }
    }
    #[cfg(not(unix))]
    anyhow::bail!("atomic publication currently requires Unix filesystem support");
    #[cfg(unix)]
    Ok(file)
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
