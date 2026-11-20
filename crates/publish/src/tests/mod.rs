//! 发布协议、激活、回滚与缓存提交的行为回归。

pub(crate) mod support;

use crate::{publish, release::lock_site, PublishConfig, RenderStats};
use monoblog_core::posts;
use std::{fs, os::unix::fs::PermissionsExt};
use support::{
    assert_no_cache_candidates, cached_node, fixture, visible_post, write_node, FAKE_NODE,
};

#[tokio::test]
async fn successful_release_receipt_is_private_and_matches_snapshot() {
    let (_dir, config, pool) = fixture().await;
    publish(&config).await.unwrap();
    let target = std::fs::read_link(config.web_dir.join("dist")).unwrap();
    let release_id = target.file_name().unwrap().to_str().unwrap();
    let receipt = config.web_dir.join(".release-status").join(release_id);
    let value: serde_json::Value =
        serde_json::from_slice(&std::fs::read(receipt).unwrap()).unwrap();
    assert_eq!(value["release"], release_id);
    assert_eq!(
        value["content_version"],
        monoblog_export::content_version(&pool).await.unwrap()
    );
    assert_eq!(value["s3"], "not_configured");
    assert!(!config.web_dir.join("dist/.release-status").exists());
}

#[tokio::test]
async fn consecutive_releases_remove_withdrawn_pages_and_keep_old_hash_assets() {
    let (_directory, config, pool) = fixture().await;
    let id = visible_post(&pool).await;
    let first = publish(&config).await.unwrap();
    assert_eq!(
        first,
        RenderStats {
            pages: 2,
            warnings: 0,
            ..RenderStats::default()
        }
    );
    let dist = config.web_dir.join("dist");
    let first_target = fs::read_link(&dist).unwrap();
    assert!(first_target.is_relative());
    assert!(dist.join("posts/visible-post/index.html").is_file());
    assert!(!dist.join(".vite/manifest.json").exists());
    let exported: serde_json::Value =
        serde_json::from_slice(&fs::read(dist.join("snapshot.json")).unwrap()).unwrap();
    assert_eq!(exported["version"], 2);
    assert_eq!(exported["posts"][0]["slug"], "visible-post");

    posts::unpublish_post(&pool, id).await.unwrap();
    fs::remove_file(config.web_dir.join("build/client/assets/main-current.js")).unwrap();
    fs::write(
        config.web_dir.join("build/client/assets/main-next.js"),
        "next compiled asset",
    )
    .unwrap();
    assert_eq!(publish(&config).await.unwrap().pages, 1);
    assert_ne!(fs::read_link(&dist).unwrap(), first_target);
    assert!(!dist.join("posts/visible-post").exists());
    assert_eq!(
        fs::read_to_string(dist.join("assets/main-current.js")).unwrap(),
        "compiled asset"
    );
    assert_eq!(
        fs::metadata(dist.join("assets/main-current.js"))
            .unwrap()
            .modified()
            .unwrap(),
        fs::metadata(
            config
                .web_dir
                .join(&first_target)
                .join("assets/main-current.js")
        )
        .unwrap()
        .modified()
        .unwrap()
    );
    assert_eq!(
        fs::read_to_string(dist.join("assets/main-next.js")).unwrap(),
        "next compiled asset"
    );
    assert!(config
        .web_dir
        .join(first_target)
        .join("posts/visible-post/index.html")
        .is_file());
}

#[tokio::test]
async fn cache_commits_privately_after_success_and_legacy_renderer_preserves_it() {
    let (_directory, config, _pool) = fixture().await;
    let cache = config.web_dir.join(".render-cache.json");
    write_node(&config.node_bin, &cached_node(1));
    let stats = publish(&config).await.unwrap();
    assert_eq!((stats.rendered, stats.reused, stats.removed), (3, 0, 1));
    assert_eq!(fs::read_to_string(&cache).unwrap(), "{\"generation\":1}");
    assert_eq!(
        fs::metadata(&cache).unwrap().permissions().mode() & 0o777,
        0o600
    );
    assert!(!config.web_dir.join("dist/.render-cache.json").exists());
    assert_no_cache_candidates(&config.web_dir);
    write_node(&config.node_bin, &cached_node(2));
    publish(&config).await.unwrap();
    assert_eq!(fs::read_to_string(&cache).unwrap(), "{\"generation\":2}");
    write_node(&config.node_bin, FAKE_NODE);
    let legacy = publish(&config).await.unwrap();
    assert_eq!((legacy.rendered, legacy.reused, legacy.removed), (0, 0, 0));
    assert_eq!(fs::read_to_string(&cache).unwrap(), "{\"generation\":2}");
    assert_no_cache_candidates(&config.web_dir);
}

#[tokio::test]
async fn cache_and_previous_release_survive_render_validation_and_hook_failures() {
    let (_directory, mut config, _pool) = fixture().await;
    write_node(&config.node_bin, &cached_node(1));
    publish(&config).await.unwrap();
    let cache = config.web_dir.join(".render-cache.json");
    let previous = fs::read_link(config.web_dir.join("dist")).unwrap();
    let cached = cached_node(2);
    let failed = format!("{cached}\nexit 7\n");
    let malformed = cached.replace("{\"generation\":2}", "malformed cache");
    let incomplete = cached.replace("printf '<rss/>' > \"$out/feed.xml\"", ": # omit feed");
    for renderer in [&failed, &malformed, &incomplete, &cached] {
        write_node(&config.node_bin, renderer);
        config.sync_cmd = Some("exit 9".into());
        assert!(publish(&config).await.is_err());
        assert_eq!(
            fs::read_link(config.web_dir.join("dist")).unwrap(),
            previous
        );
        assert_eq!(fs::read_to_string(&cache).unwrap(), "{\"generation\":1}");
        assert_no_cache_candidates(&config.web_dir);
        assert_eq!(
            fs::read_dir(config.web_dir.join("releases"))
                .unwrap()
                .count(),
            1
        );
    }
    config.sync_cmd = None;
    publish(&config).await.unwrap();
    assert_eq!(fs::read_to_string(cache).unwrap(), "{\"generation\":2}");
}

#[tokio::test]
async fn cache_commit_failure_rolls_back_local_release_and_cleans_candidate() {
    let (_directory, config, _pool) = fixture().await;
    publish(&config).await.unwrap();
    let previous = fs::read_link(config.web_dir.join("dist")).unwrap();
    let cache = config.web_dir.join(".render-cache.json");
    fs::create_dir(&cache).unwrap();
    fs::write(cache.join("preserved"), "old cache location").unwrap();
    write_node(&config.node_bin, &cached_node(1));
    let error = publish(&config).await.unwrap_err();
    assert!(error.to_string().contains("cache commit failed"));
    assert_eq!(
        fs::read_link(config.web_dir.join("dist")).unwrap(),
        previous
    );
    assert_eq!(
        fs::read_to_string(cache.join("preserved")).unwrap(),
        "old cache location"
    );
    assert_no_cache_candidates(&config.web_dir);
    assert_eq!(
        fs::read_dir(config.web_dir.join("releases"))
            .unwrap()
            .count(),
        1
    );
}

#[tokio::test]
async fn renderer_failure_preserves_previous_release_and_removes_staging_output() {
    let (_directory, config, _pool) = fixture().await;
    publish(&config).await.unwrap();
    let previous = fs::read_link(config.web_dir.join("dist")).unwrap();
    let releases = fs::read_dir(config.web_dir.join("releases"))
        .unwrap()
        .count();
    write_node(
        &config.node_bin,
        "#!/bin/sh\ncat >/dev/null\necho 'intentional failure' >&2\nexit 7\n",
    );
    assert!(publish(&config).await.is_err());
    assert_eq!(
        fs::read_link(config.web_dir.join("dist")).unwrap(),
        previous
    );
    assert_eq!(
        fs::read_dir(config.web_dir.join("releases"))
            .unwrap()
            .count(),
        releases
    );
    assert_eq!(
        fs::read_to_string(config.web_dir.join("dist/index.html")).unwrap(),
        "<html>new release</html>"
    );
}

#[tokio::test]
async fn incomplete_renderer_output_does_not_activate() {
    let (_directory, config, _pool) = fixture().await;
    publish(&config).await.unwrap();
    let previous = fs::read_link(config.web_dir.join("dist")).unwrap();
    let incomplete = FAKE_NODE.replace("printf '<rss/>' > \"$out/feed.xml\"", ": # omit feed");
    write_node(&config.node_bin, &incomplete);
    let error = publish(&config).await.unwrap_err();
    assert!(error.to_string().contains("feed.xml"));
    assert_eq!(
        fs::read_link(config.web_dir.join("dist")).unwrap(),
        previous
    );
}

#[tokio::test]
async fn legacy_directory_is_preserved_and_hook_failure_restores_its_content() {
    let (_directory, mut config, _pool) = fixture().await;
    fs::create_dir_all(config.web_dir.join("dist/assets")).unwrap();
    fs::write(config.web_dir.join("dist/index.html"), "old deployment").unwrap();
    fs::write(
        config.web_dir.join("dist/assets/main-old.js"),
        "old hash asset",
    )
    .unwrap();
    config.sync_cmd = Some("test -f \"$MONOBLOG_DIST/feed.xml\"; exit 9".into());
    assert!(publish(&config).await.is_err());
    assert_eq!(
        fs::read_to_string(config.web_dir.join("dist/index.html")).unwrap(),
        "old deployment"
    );
    let previous = fs::read_link(config.web_dir.join("dist")).unwrap();
    assert!(previous.to_string_lossy().starts_with("releases/legacy-"));
    config.sync_cmd = None;
    publish(&config).await.unwrap();
    assert_eq!(
        fs::read_to_string(config.web_dir.join("dist/assets/main-old.js")).unwrap(),
        "old hash asset"
    );
    assert_eq!(
        fs::read_to_string(config.web_dir.join(previous).join("index.html")).unwrap(),
        "old deployment"
    );
}

#[tokio::test]
async fn missing_compiled_bundles_and_cross_process_lock_block_publication() {
    let (_directory, config, _pool) = fixture().await;
    let lock = lock_site(&config.web_dir).unwrap();
    assert!(publish(&config)
        .await
        .unwrap_err()
        .to_string()
        .contains("already running"));
    drop(lock);
    fs::remove_file(config.web_dir.join("build/server/render.mjs")).unwrap();
    assert!(publish(&config)
        .await
        .unwrap_err()
        .to_string()
        .contains("compiled"));
    assert!(!config.web_dir.join("dist").exists());
}

#[test]
fn cli_flags_select_deployed_directory_and_preserve_sqlite_urls() {
    let directory = tempfile::tempdir().unwrap();
    let config = PublishConfig::from_args([
        "--web-dir".into(),
        directory.path().to_string_lossy().into_owned(),
        "--db".into(),
        "sqlite:/tmp/content.db".into(),
    ])
    .unwrap();
    assert_eq!(config.web_dir, directory.path().canonicalize().unwrap());
    assert_eq!(config.database_url, "sqlite:/tmp/content.db");
    assert!(PublishConfig::from_args(["--db".into()]).is_err());
    assert!(PublishConfig::from_args(["--unknown".into()]).is_err());
}
