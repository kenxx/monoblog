//! 发布锁、产物验证、旧资源保留与原子激活/回滚。

use crate::RenderStats;
use anyhow::{bail, ensure, Context, Result};
use std::{
    fs::{self, File, OpenOptions},
    path::{Path, PathBuf},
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
    bail!("atomic publication currently requires Unix filesystem support");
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

/// 旧页面或浏览器缓存仍可能引用旧哈希，只补缺失 assets；旧 HTML 不进入新 release。
pub(crate) fn retain_previous_assets(previous: &Path, release: &Path) -> Result<()> {
    if !previous.is_dir() {
        return Ok(());
    }
    fs::create_dir_all(release)?;
    for entry in fs::read_dir(previous)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let destination = release.join(entry.file_name());
        if kind.is_dir() {
            retain_previous_assets(&entry.path(), &destination)?;
        } else if kind.is_file() && !destination.exists() {
            // 哈希资源不可变，硬链接保留 mtime，跨文件系统时退回复制。
            if fs::hard_link(entry.path(), &destination).is_err() {
                fs::copy(entry.path(), &destination)?;
                let modified = entry.metadata()?.modified()?;
                File::options()
                    .write(true)
                    .open(destination)?
                    .set_times(fs::FileTimes::new().set_modified(modified))?;
            }
        }
    }
    Ok(())
}

#[cfg(unix)]
fn replace_link(web_dir: &Path, target: &Path, temporary_name: &str) -> Result<()> {
    use std::os::unix::fs::symlink;
    let temporary = web_dir.join(temporary_name);
    symlink(target, &temporary).context("failed to create publication symlink")?;
    if let Err(error) = fs::rename(&temporary, web_dir.join("dist")) {
        let _ = fs::remove_file(&temporary);
        return Err(error).context("failed to atomically activate publication symlink");
    }
    Ok(())
}

#[derive(Debug)]
pub(crate) struct Activation {
    web_dir: PathBuf,
    previous: Option<PathBuf>,
    committed: bool,
    rollback_name: String,
}

impl Activation {
    pub(crate) fn activate(web_dir: &Path, release: &Path) -> Result<Self> {
        let dist = web_dir.join("dist");
        let metadata = match fs::symlink_metadata(&dist) {
            Ok(metadata) => Some(metadata),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(error).context("failed to inspect active publication"),
        };
        let mut migrated = None;
        let previous = match metadata {
            Some(metadata) if metadata.file_type().is_symlink() => Some(fs::read_link(&dist)?),
            Some(metadata) if metadata.is_dir() => {
                let backup = tempfile::Builder::new()
                    .prefix("legacy-")
                    .tempdir_in(web_dir.join("releases"))?
                    .keep();
                fs::remove_dir(&backup)?;
                fs::rename(&dist, &backup).context("failed to preserve existing dist directory")?;
                migrated = Some(backup.clone());
                Some(backup.strip_prefix(web_dir)?.to_path_buf())
            }
            Some(_) => bail!("dist must be a directory or symlink; existing file was preserved"),
            None => None,
        };
        #[cfg(unix)]
        let result = replace_link(
            web_dir,
            release.strip_prefix(web_dir)?,
            &format!(
                ".dist-next-{}",
                release.file_name().unwrap().to_string_lossy()
            ),
        );
        #[cfg(not(unix))]
        let result: Result<()> = Err(anyhow::anyhow!(
            "atomic publication currently requires Unix filesystem support"
        ));
        if let Err(error) = result {
            if let Some(backup) = migrated {
                fs::rename(backup, dist).context(
                    "activation failed and original dist directory could not be restored",
                )?;
            }
            return Err(error);
        }
        Ok(Self {
            web_dir: web_dir.to_path_buf(),
            previous,
            committed: false,
            rollback_name: format!(
                ".dist-rollback-{}",
                release.file_name().unwrap().to_string_lossy()
            ),
        })
    }

    pub(crate) fn commit(&mut self) {
        self.committed = true;
    }

    pub(crate) fn rollback(&mut self) -> Result<()> {
        if self.committed {
            return Ok(());
        }
        match &self.previous {
            Some(previous) => {
                #[cfg(unix)]
                replace_link(&self.web_dir, previous, &self.rollback_name)?;
                #[cfg(not(unix))]
                bail!("publication rollback requires Unix filesystem support");
            }
            None => fs::remove_file(self.web_dir.join("dist"))?,
        }
        self.committed = true;
        Ok(())
    }
}

impl Drop for Activation {
    fn drop(&mut self) {
        if let Err(error) = self.rollback() {
            eprintln!("publication rollback failed: {error:#}");
        }
    }
}
