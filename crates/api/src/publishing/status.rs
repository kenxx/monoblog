//! 读取当前本地 release 及其私有激活记录，兼容旧发布器。

use serde::{Deserialize, Serialize};
use std::path::{Component, Path};

#[derive(Deserialize, Serialize)]
pub(super) struct LocalActivation {
    release: String,
    content_version: Option<String>,
    pub(super) publication_revision: Option<String>,
    activated_at: Option<String>,
    s3: Option<String>,
}

pub(super) async fn active_release(web_dir: &Path) -> Option<LocalActivation> {
    let dist = web_dir.join("dist");
    if !tokio::fs::metadata(dist.join("index.html"))
        .await
        .ok()?
        .is_file()
    {
        return None;
    }
    let Ok(target) = tokio::fs::read_link(&dist).await else {
        return Some(LocalActivation {
            release: "legacy-dist".into(),
            content_version: None,
            publication_revision: None,
            activated_at: None,
            s3: None,
        });
    };
    let mut components = target.components();
    let id = match (components.next(), components.next(), components.next()) {
        (Some(Component::Normal(parent)), Some(Component::Normal(id)), None)
            if parent == "releases" =>
        {
            id.to_str()?
        }
        _ => return None,
    };
    let receipt = tokio::fs::read(web_dir.join(".release-status").join(id)).await;
    if let Some(receipt) = receipt
        .ok()
        .and_then(|bytes| serde_json::from_slice::<LocalActivation>(&bytes).ok())
        .filter(|receipt| receipt.release == id)
    {
        return Some(receipt);
    }
    Some(LocalActivation {
        release: id.into(),
        content_version: None,
        publication_revision: None,
        activated_at: None,
        s3: None,
    })
}

pub(super) fn failure_stage(stderr: &str) -> &'static str {
    stderr
        .lines()
        .rev()
        .find_map(|line| match line.strip_prefix("PUBLICATION_STAGE=")? {
            "prepare" => Some("prepare"),
            "snapshot" => Some("snapshot"),
            "render" => Some("render"),
            "verify" => Some("verify"),
            "s3_sync" => Some("s3_sync"),
            "s3_stage" => Some("s3_stage"),
            "s3_switch" => Some("s3_switch"),
            "s3_purge" => Some("s3_purge"),
            "local_activation" => Some("local_activation"),
            "hooks" => Some("hooks"),
            "cache_commit" => Some("cache_commit"),
            "receipt" => Some("receipt"),
            _ => None,
        })
        .unwrap_or("publisher")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stage_is_allowlisted_and_uses_the_last_known_marker() {
        let stderr =
            "PUBLICATION_STAGE=prepare\nPUBLICATION_STAGE=render\nPUBLICATION_STAGE=invalid\n";
        assert_eq!(failure_stage(stderr), "render");
        assert_eq!(failure_stage("legacy log"), "publisher");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn reports_only_the_release_targeted_by_dist() {
        let temp = tempfile::tempdir().unwrap();
        let web = temp.path();
        for id in ["release-first", "release-next"] {
            let dir = web.join("releases").join(id);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("index.html"), "test").unwrap();
        }
        let status = web.join(".release-status");
        std::fs::create_dir(&status).unwrap();
        for id in ["release-first", "release-next"] {
            let json = serde_json::json!({
                "release": id,
                "content_version": id,
                "activated_at": "2026-01-01",
            });
            std::fs::write(status.join(id), json.to_string()).unwrap();
        }
        std::os::unix::fs::symlink("releases/release-first", web.join("dist")).unwrap();
        let active = active_release(web).await.unwrap();
        assert_eq!(active.release, "release-first");
        assert_eq!(active.content_version.as_deref(), Some("release-first"));
        std::fs::remove_file(status.join("release-first")).unwrap();
        let legacy = active_release(web).await.unwrap();
        assert_eq!(legacy.release, "release-first");
        assert_eq!(legacy.content_version, None);
    }
}
