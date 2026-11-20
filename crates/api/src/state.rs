//! 启动配置与共享应用状态。

use crate::{
    ai::{process::AiWorker, MAX_CONCURRENT as AI_MAX_CONCURRENT},
    auth::LOGIN_MAX_CONCURRENT,
    publishing::process::{resolve_publisher, Publisher},
};
use anyhow::Context;
use monoblog_core::{auth, db};
use std::{
    collections::{HashMap, HashSet},
    net::IpAddr,
    path::{Path, PathBuf},
    sync::Arc,
    time::Instant,
};
use tokio::sync::{Mutex, Semaphore};

#[derive(Clone)]
pub(crate) struct AppState {
    pub(crate) web_dir: Arc<PathBuf>,
    pub(crate) db: sqlx::SqlitePool,
    pub(crate) media_root: Arc<PathBuf>,
    pub(crate) logins: Arc<Mutex<HashMap<IpAddr, Vec<Instant>>>>,
    pub(crate) login_work: Arc<Semaphore>,
    pub(crate) ai_work: Arc<Semaphore>,
    pub(crate) ai_worker: AiWorker,
    pub(crate) publisher: Publisher,
    pub(crate) build_lock: Arc<Mutex<()>>,
    pub(crate) cookie_secure: bool,
    pub(crate) trusted_proxies: Arc<HashSet<IpAddr>>,
}

impl AppState {
    pub(crate) async fn from_env() -> anyhow::Result<Self> {
        let database_url =
            std::env::var("DATABASE_URL").unwrap_or_else(|_| "sqlite:monoblog.db".to_string());
        let pool = db::connect(&database_url).await?;
        tracing::info!(event = "database_ready", "database ready");

        // 单账号播种：库里没有 admin 行时，用 ADMIN_PASSWORD 创建。
        match auth::admin_password_hash(&pool).await? {
            Some(_) => tracing::info!(event = "admin_ready", "admin account exists"),
            None => {
                let pw = std::env::var("ADMIN_PASSWORD").map_err(|_| {
                    anyhow::anyhow!(
                        "first run: set ADMIN_PASSWORD env (>= 8 chars) to create the admin account"
                    )
                })?;
                auth::ensure_admin(&pool, &pw).await?;
                tracing::info!(event = "admin_created", "admin account created");
            }
        }

        let database_file = pool.connect_options().get_filename().to_path_buf();
        let database_dir = database_file
            .parent()
            .filter(|path| !path.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        let media_root = database_dir.join("data/uploads");
        tokio::fs::create_dir_all(&media_root)
            .await
            .context("failed to create local uploads directory")?;
        let media_root = Arc::new(
            media_root
                .canonicalize()
                .context("failed to resolve local uploads directory")?,
        );

        let web_dir = std::path::absolute(crate::static_site::web_dir())
            .context("failed to resolve publication web directory")?;
        let state = AppState {
            web_dir: Arc::new(web_dir),
            db: pool,
            media_root,
            logins: Arc::new(Mutex::new(HashMap::new())),
            login_work: Arc::new(Semaphore::new(LOGIN_MAX_CONCURRENT)),
            ai_work: Arc::new(Semaphore::new(AI_MAX_CONCURRENT)),
            ai_worker: AiWorker::from_env(),
            publisher: resolve_publisher(),
            build_lock: Arc::new(Mutex::new(())),
            cookie_secure: match std::env::var("COOKIE_SECURE").as_deref() {
                Ok("true" | "1") => true,
                Ok("false" | "0") | Err(_) => false,
                Ok(_) => anyhow::bail!("COOKIE_SECURE must be true|false|1|0"),
            },
            trusted_proxies: Arc::new(
                std::env::var("TRUSTED_PROXY_IPS")
                    .unwrap_or_default()
                    .split(',')
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::parse::<IpAddr>)
                    .collect::<Result<HashSet<_>, _>>()
                    .map_err(|_| {
                        anyhow::anyhow!(
                            "TRUSTED_PROXY_IPS must be a comma-separated list of IP addresses"
                        )
                    })?,
            ),
        };
        tracing::info!(event = "publisher_ready", publisher = ?state.publisher, "publisher configured");
        Ok(state)
    }
}
