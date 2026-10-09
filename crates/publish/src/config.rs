//! 发布器部署路径、数据库和运行环境配置。

use anyhow::{bail, Context, Result};
use std::path::PathBuf;

#[derive(Debug, Clone)]
pub struct PublishConfig {
    pub web_dir: PathBuf,
    pub database_url: String,
    pub node_bin: PathBuf,
    pub sync_cmd: Option<String>,
    pub s3_bucket: Option<String>,
    pub purge_cmd: Option<String>,
}

pub(crate) fn nonempty_env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .filter(|value| !value.trim().is_empty())
}

fn default_web_dir() -> PathBuf {
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.extend([dir.join("web"), dir.join("../web"), dir.join("../../web")]);
        }
    }
    candidates.push(PathBuf::from("web"));
    candidates
        .into_iter()
        .find(|path| path.is_dir())
        .unwrap_or_else(|| PathBuf::from("web"))
}

impl PublishConfig {
    pub fn from_args(args: impl IntoIterator<Item = String>) -> Result<Self> {
        let mut web_dir = nonempty_env("MONOBLOG_WEB_DIR").map(PathBuf::from);
        let mut database_url = nonempty_env("MONOBLOG_DB").or_else(|| nonempty_env("DATABASE_URL"));
        let mut args = args.into_iter();
        while let Some(arg) = args.next() {
            match arg.as_str() {
                "--web-dir" => {
                    web_dir = Some(PathBuf::from(
                        args.next().context("--web-dir requires a directory")?,
                    ))
                }
                "--db" => {
                    database_url = Some(args.next().context("--db requires a SQLite URL or path")?)
                }
                _ => bail!("unknown argument: {arg}"),
            }
        }
        let web_dir = web_dir
            .unwrap_or_else(default_web_dir)
            .canonicalize()
            .context("web directory not found; set --web-dir or MONOBLOG_WEB_DIR")?;
        let database_url = database_url.unwrap_or_else(|| {
            web_dir
                .parent()
                .unwrap_or(&web_dir)
                .join("monoblog.db")
                .to_string_lossy()
                .into_owned()
        });
        Ok(Self {
            web_dir,
            database_url: monoblog_export::normalize_db_url(database_url),
            node_bin: nonempty_env("NODE_BIN")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("node")),
            sync_cmd: nonempty_env("SYNC_CMD"),
            s3_bucket: nonempty_env("S3_BUCKET"),
            purge_cmd: nonempty_env("PURGE_CMD"),
        })
    }
}
