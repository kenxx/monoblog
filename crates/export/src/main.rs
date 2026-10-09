//! monoblog-export: 独立的内容快照导出工具。
//!
//! 默认写入当前目录的 `content.json`，不修改前端源码。
//! 用法：monoblog-export --db /path/to/monoblog.db --out content.json
//! 数据库地址优先级：`--db` > `DATABASE_URL` > `sqlite:monoblog.db`。

use monoblog_core::db;
use monoblog_export::{normalize_db_url, snapshot_json};
use std::io::Write;
use std::path::{Path, PathBuf};

fn parse_args_from(
    args: impl IntoIterator<Item = String>,
    environment_db: Option<String>,
) -> anyhow::Result<(String, PathBuf)> {
    let mut db_url: Option<String> = None;
    let mut out = PathBuf::from("content.json");
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--db" => {
                db_url = Some(
                    args.next()
                        .ok_or_else(|| anyhow::anyhow!("--db requires a value"))?,
                )
            }
            "--out" => {
                out = PathBuf::from(
                    args.next()
                        .ok_or_else(|| anyhow::anyhow!("--out requires a value"))?,
                )
            }
            _ => anyhow::bail!("unknown argument: {arg}"),
        }
    }
    let db_url = normalize_db_url(
        db_url
            .or(environment_db)
            .unwrap_or_else(|| "sqlite:monoblog.db".to_string()),
    );
    Ok((db_url, out))
}

/// 先写到同一目录的临时文件，再替换正式文件，避免失败留下半份 JSON。
fn write_export(out: &Path, content: &[u8]) -> anyhow::Result<()> {
    let parent = out
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    std::fs::create_dir_all(parent)?;
    let temporary = parent.join(format!(
        ".monoblog-export-{}-{}.tmp",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)?
            .as_nanos()
    ));
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary)?;
    let result = (|| -> anyhow::Result<()> {
        file.write_all(content)?;
        file.sync_all()?;
        std::fs::rename(&temporary, out)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&temporary);
    }
    result
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let (db_url, out) =
        parse_args_from(std::env::args().skip(1), std::env::var("DATABASE_URL").ok())?;
    let pool = db::connect_existing(&db_url).await?;
    let bytes = snapshot_json(&pool).await?;
    let doc: serde_json::Value = serde_json::from_slice(&bytes)?;
    let count = |key: &str| doc[key].as_array().map_or(0, Vec::len);
    let version = &doc["version"];
    let n_posts = count("posts");
    let n_pages = count("pages");
    let n_categories = count("categories");
    let n_tags = count("tags");
    let n_albums = count("albums");

    write_export(&out, &bytes)?;
    println!(
        "export done (v{version}): {n_posts} posts, {n_pages} pages, \
         {n_categories} categories, {n_tags} tags, {n_albums} albums -> {}",
        out.display()
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cli_preserves_sqlite_urls_and_validates_arguments() {
        let args = |values: &[&str]| {
            values
                .iter()
                .map(|value| value.to_string())
                .collect::<Vec<_>>()
        };
        assert_eq!(
            parse_args_from(args(&[]), None).unwrap().0,
            "sqlite:monoblog.db"
        );
        assert_eq!(
            parse_args_from(args(&[]), None).unwrap().1,
            PathBuf::from("content.json")
        );
        for url in ["sqlite:test.db", "sqlite://test.db", "sqlite::memory:"] {
            assert_eq!(parse_args_from(args(&["--db", url]), None).unwrap().0, url);
        }
        assert_eq!(
            parse_args_from(args(&["--db", "/tmp/test.db"]), None)
                .unwrap()
                .0,
            "sqlite:/tmp/test.db"
        );
        assert_eq!(
            parse_args_from(args(&[]), Some("sqlite:environment.db".into()))
                .unwrap()
                .0,
            "sqlite:environment.db"
        );
        assert_eq!(
            parse_args_from(args(&["--db", "chosen.db"]), Some("ignored.db".into()))
                .unwrap()
                .0,
            "sqlite:chosen.db"
        );
        assert!(parse_args_from(args(&["--db"]), None).is_err());
        assert!(parse_args_from(args(&["--out"]), None).is_err());
        assert!(parse_args_from(args(&["--unknown"]), None).is_err());
    }

    #[test]
    fn export_writer_replaces_the_complete_document() {
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("nested/content.json");
        write_export(&out, br#"{"first":true}"#).unwrap();
        write_export(&out, br#"{"second":true}"#).unwrap();
        assert_eq!(std::fs::read(&out).unwrap(), br#"{"second":true}"#);
        assert_eq!(std::fs::read_dir(out.parent().unwrap()).unwrap().count(), 1);
    }

    #[tokio::test]
    async fn export_rejects_a_missing_database_instead_of_creating_it() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("missing.db");
        assert!(db::connect_existing(&format!("sqlite:{}", path.display()))
            .await
            .is_err());
        assert!(!path.exists());
    }
}
