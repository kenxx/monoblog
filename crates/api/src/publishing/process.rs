//! 发布程序解析、数据库路径传递及有界子进程管理。

use sqlx::ConnectOptions;
use std::{
    collections::VecDeque,
    path::{Path, PathBuf},
    process::{Output, Stdio},
    time::Duration,
};
use tokio::io::{AsyncRead, AsyncReadExt};

/// 构建输出只在内存保留最后 64 KiB（stdout / stderr 分别限额）。
pub(crate) const BUILD_LOG_MAX_BYTES: usize = 64 * 1024;
pub(crate) use monoblog_core::publication::PENDING_JOURNAL as JOURNAL;

#[derive(Clone, Debug)]
pub(crate) enum Publisher {
    Native(PathBuf),
    Script(PathBuf),
}

impl Publisher {
    pub(crate) fn path(&self) -> &std::path::Path {
        match self {
            Self::Native(path) | Self::Script(path) => path,
        }
    }
}

async fn read_build_output(mut pipe: impl AsyncRead + Unpin) -> std::io::Result<Vec<u8>> {
    let mut tail = VecDeque::with_capacity(BUILD_LOG_MAX_BYTES);
    let mut buf = [0u8; 8192];
    loop {
        let n = pipe.read(&mut buf).await?;
        if n == 0 {
            return Ok(tail.into_iter().collect());
        }
        tail.extend(&buf[..n]);
        let excess = tail.len().saturating_sub(BUILD_LOG_MAX_BYTES);
        tail.drain(..excess);
    }
}

/// 取消请求或超时时清理发布器及其 Node / 兼容脚本子进程。
#[cfg(unix)]
struct BuildProcessGroup(Option<u32>);

#[cfg(unix)]
impl Drop for BuildProcessGroup {
    fn drop(&mut self) {
        if let Some(pid) = self.0 {
            // SAFETY: pid 来自本次 spawn，process_group(0) 创建独立进程组；负值只影响该组。
            unsafe {
                libc::kill(-(pid as i32), libc::SIGKILL);
            }
        }
    }
}

pub(crate) fn publish_database_url(pool: &sqlx::SqlitePool) -> Result<String, String> {
    let options = pool.connect_options();
    // 使用绝对占位路径获取连接参数，SQLx 的 memory URI 序列化会把 file:... 当作端口。
    let mut url = options
        .as_ref()
        .clone()
        .filename("/")
        .create_if_missing(false)
        .to_url_lossy();
    if url
        .query_pairs()
        .any(|(key, value)| key == "mode" && value == "memory")
    {
        return Err("in-memory databases cannot be exported by a separate process".into());
    }
    let path = options
        .get_filename()
        .canonicalize()
        .map_err(|e| format!("failed to resolve publication database path: {e}"))?;
    let path = path
        .to_str()
        .ok_or("publication database path must be UTF-8")?;
    // URL path setter 保留已有 %xx，先转义字面 % 避免导出器打开另一个文件。
    url.set_path(&path.replace('%', "%25"));
    Ok(url.to_string())
}

pub(crate) async fn run_publisher(
    publisher: &Publisher,
    timeout: Duration,
    database_url: Option<&str>,
    web_dir: Option<&Path>,
) -> Result<Output, String> {
    publisher_command(publisher, timeout, database_url, web_dir, false).await
}

pub(crate) async fn recover_if_pending(
    publisher: &Publisher,
    web_dir: &Path,
) -> Result<(), String> {
    if !matches!(publisher, Publisher::Native(_)) || !web_dir.join(JOURNAL).is_file() {
        return Ok(());
    }
    let result = publisher_command(
        publisher,
        Duration::from_secs(30),
        None,
        Some(web_dir),
        true,
    )
    .await?;
    if result.status.success() {
        Ok(())
    } else {
        Err(format!(
            "publication reconciliation failed: {}",
            String::from_utf8_lossy(&result.stderr)
        ))
    }
}

async fn publisher_command(
    publisher: &Publisher,
    timeout: Duration,
    database_url: Option<&str>,
    web_dir: Option<&Path>,
    reconcile: bool,
) -> Result<Output, String> {
    // 转绝对路径后再切 cwd，避免兼容脚本的相对路径被拼接两次。
    let path = publisher
        .path()
        .canonicalize()
        .map_err(|e| format!("publisher not found: {e}"))?;
    let mut cmd = match publisher {
        Publisher::Native(_) => tokio::process::Command::new(&path),
        Publisher::Script(_) => {
            let mut cmd = tokio::process::Command::new("bash");
            cmd.arg(&path);
            if let Some(root) = path.parent().and_then(|dir| dir.parent()) {
                cmd.current_dir(root);
            }
            cmd
        }
    };
    if let Some(web_dir) = web_dir {
        cmd.env("MONOBLOG_WEB_DIR", web_dir);
    }
    if reconcile {
        cmd.arg("--reconcile");
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if let Some(database_url) = database_url {
        // 子进程切换到脚本仓库目录后，仍导出当前 API 实际打开的数据库。
        cmd.env("MONOBLOG_DB", database_url);
    }
    #[cfg(unix)]
    cmd.process_group(0);
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("failed to run publisher: {e}"))?;
    #[cfg(unix)]
    let mut group = BuildProcessGroup(child.id());
    let stdout = child.stdout.take().expect("stdout was configured as piped");
    let stderr = child.stderr.take().expect("stderr was configured as piped");
    let outcome = tokio::time::timeout(timeout, async {
        let (status, stdout, stderr) = tokio::try_join!(
            child.wait(),
            read_build_output(stdout),
            read_build_output(stderr)
        )?;
        Ok::<_, std::io::Error>(Output {
            status,
            stdout,
            stderr,
        })
    })
    .await;
    match outcome {
        Ok(Ok(output)) => {
            #[cfg(unix)]
            {
                group.0 = None;
            }
            Ok(output)
        }
        failed => {
            #[cfg(unix)]
            drop(group);
            let _ = child.kill().await;
            match failed {
                Err(_) => Err(format!(
                    "build timed out after {} seconds",
                    timeout.as_secs()
                )),
                Ok(Err(e)) => Err(format!("failed to read publish output: {e}")),
                Ok(Ok(_)) => unreachable!(),
            }
        }
    }
}

#[cfg(test)]
pub(crate) async fn run_publish_script(
    script: &std::path::Path,
    timeout: Duration,
    database_url: Option<&str>,
) -> Result<Output, String> {
    run_publisher(
        &Publisher::Script(script.to_path_buf()),
        timeout,
        database_url,
        None,
    )
    .await
}

fn resolve_program_path(program: PathBuf) -> PathBuf {
    if program.components().count() > 1 || program.is_file() {
        return program;
    }
    std::env::var_os("PATH")
        .and_then(|path| {
            std::env::split_paths(&path)
                .map(|dir| dir.join(&program))
                .find(|path| path.is_file())
        })
        .unwrap_or(program)
}

/// 默认调用与 API 同目录的发布器；显式脚本配置仍兼容旧部署。
pub(crate) fn resolve_publisher() -> Publisher {
    if let Ok(path) = std::env::var("PUBLISH_BIN") {
        if !path.trim().is_empty() {
            return Publisher::Native(resolve_program_path(PathBuf::from(path)));
        }
    }
    if let Ok(path) = std::env::var("PUBLISH_SCRIPT") {
        if !path.trim().is_empty() {
            return Publisher::Script(PathBuf::from(path));
        }
    }
    let name = format!("monoblog-publish{}", std::env::consts::EXE_SUFFIX);
    Publisher::Native(
        std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(|dir| dir.join(&name)))
            .unwrap_or_else(|| PathBuf::from(name)),
    )
}
