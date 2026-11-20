//! 编译独立于发布：只读取数据库和已编译的 web/build，不运行包管理器或编译器。

use monoblog_publish::{prune_releases, publish, reconcile, retry_s3_pointer, PublishConfig};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|arg| arg == "--help" || arg == "-h") {
        println!("Usage: monoblog-publish [--web-dir <directory>] [--db <SQLite URL or path>]\n       monoblog-publish --reconcile [--web-dir <directory>]\n       monoblog-publish --prune [--keep <count>] [--apply] [--web-dir <directory>]\n       monoblog-publish --retry-s3-pointer [--web-dir <directory>] [--db <SQLite URL or path>]\n\nReads web/build/client and web/build/server/render.mjs; activates a release at web/dist.\nS3 synchronization uses the database's admin storage settings when explicitly enabled.\nEnvironment: MONOBLOG_WEB_DIR, MONOBLOG_DB, DATABASE_URL, NODE_BIN,\nBUILD_SITE_URL, PUBLIC_API_BASE, SYNC_CMD, PURGE_CMD; S3_* for legacy deployments.");
        return Ok(());
    }
    if args.first().is_some_and(|arg| arg == "--retry-s3-pointer") {
        let config = PublishConfig::from_args(args.into_iter().skip(1))?;
        retry_s3_pointer(&config).await?;
        return Ok(());
    }
    if args.first().is_some_and(|arg| arg == "--prune") {
        let mut apply = false;
        let mut keep = 3;
        let mut config_args = Vec::new();
        let mut rest = args.into_iter().skip(1);
        while let Some(arg) = rest.next() {
            match arg.as_str() {
                "--apply" => apply = true,
                "--keep" => {
                    keep = rest
                        .next()
                        .ok_or_else(|| anyhow::anyhow!("--keep requires a number"))?
                        .parse()?
                }
                "--web-dir" => {
                    config_args.push(arg);
                    config_args.push(
                        rest.next()
                            .ok_or_else(|| anyhow::anyhow!("--web-dir requires a directory"))?,
                    );
                }
                _ => anyhow::bail!("unknown prune argument: {arg}"),
            }
        }
        let config = PublishConfig::from_args(config_args)?;
        for release in prune_releases(&config.web_dir, keep, apply)? {
            println!("{} {release}", if apply { "PRUNED" } else { "WOULD_PRUNE" });
        }
        return Ok(());
    }
    if args.first().is_some_and(|arg| arg == "--reconcile") {
        let config = PublishConfig::from_args(args.into_iter().skip(1))?;
        if reconcile(&config.web_dir)? {
            println!("PUBLICATION_RECONCILED=1");
        }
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
