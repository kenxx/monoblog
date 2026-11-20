//! monoblog-api: 后台管理 API + 公开评论 API（Axum）。
//!
//! HTTP 服务：
//! - `/`：已发布公开站点（web/dist）；尚未发布时提示进入后台。
//! - `/api/admin/*`：需登录会话（HttpOnly Cookie），作者全权；
//! - `/api/public/posts/:slug/comments`：公开评论读写（评论需两级开关都开）；
//! - `/admin/*`：后台 SPA 静态托管（web/dist-admin 存在时）。
//!
//! 环境变量：
//! - `DATABASE_URL`：默认 `sqlite:monoblog.db`（相对当前目录）
//! - `ADMIN_PASSWORD`：首次启动时播种单账号口令（>= 8 位）；已有账号后忽略
//! - `PORT`：默认 3000
//! - `PUBLISH_BIN`：覆盖原生发布器路径（默认与 API 同目录的 monoblog-publish）
//! - `PUBLISH_SCRIPT`：显式启用旧自定义发布脚本，仅作兼容
//! - `MONOBLOG_WEB_DIR`：部署的 web 目录（client / renderer / admin 编译产物）
//! - 存储：默认数据库旁 data/uploads；S3 在后台配置，S3_* 仅兼容旧部署
//! - 日志：默认 stderr/INFO；RUST_LOG 调整级别，LOG_DIR 开启按天轮换的 JSON 日志

mod ai;
mod auth;
mod handlers;
mod local_media;
mod logging;
mod media_prepare;
mod publishing;
mod response;
mod router;
mod state;
mod static_site;

#[cfg(test)]
mod tests;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let _log_guard = logging::init()?;
    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(3000);
    let state = state::AppState::from_env().await?;
    if let Err(error) =
        publishing::process::recover_if_pending(&state.publisher, &state.web_dir).await
    {
        tracing::error!(%error, "local publication reconciliation remains pending");
    }
    let app = router::build_router(state);
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port)).await?;
    tracing::info!(event = "server_started", port, "monoblog-api listening");
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await?;
    tracing::info!(event = "server_stopped", "monoblog-api stopped");
    Ok(())
}

async fn shutdown_signal() {
    let interrupt = async {
        if tokio::signal::ctrl_c().await.is_err() {
            tracing::error!(
                event = "shutdown_signal_error",
                "failed to listen for Ctrl+C"
            );
            std::future::pending::<()>().await;
        }
    };
    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(_) => {
                tracing::error!(
                    event = "shutdown_signal_error",
                    "failed to listen for SIGTERM"
                );
                std::future::pending::<()>().await;
            }
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! { () = interrupt => {}, () = terminate => {} }
    tracing::info!(event = "server_stopping", "shutdown requested");
}
