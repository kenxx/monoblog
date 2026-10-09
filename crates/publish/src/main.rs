//! 编译独立于发布：只读取数据库和已编译的 web/build，不运行包管理器或编译器。

use monoblog_publish::{publish, PublishConfig};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|arg| arg == "--help" || arg == "-h") {
        println!("Usage: monoblog-publish [--web-dir <directory>] [--db <SQLite URL or path>]\n\nReads web/build/client and web/build/server/render.mjs; activates a release at web/dist.\nS3 synchronization uses the database's admin storage settings when explicitly enabled.\nEnvironment: MONOBLOG_WEB_DIR, MONOBLOG_DB, DATABASE_URL, NODE_BIN,\nBUILD_SITE_URL, PUBLIC_API_BASE, SYNC_CMD, PURGE_CMD; S3_* for legacy deployments.");
        return Ok(());
    }
    let config = PublishConfig::from_args(args)?;
    let stats = publish(&config).await?;
    println!("PAGES={}", stats.pages);
    println!("WARNINGS={}", stats.warnings);
    println!("RENDERED={}", stats.rendered);
    println!("REUSED={}", stats.reused);
    println!("REMOVED={}", stats.removed);
    Ok(())
}
