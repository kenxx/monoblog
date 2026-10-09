//! 临时部署目录、内容 fixture 和 renderer 测试替身。

use crate::PublishConfig;
use monoblog_core::{db, models::NewPost, posts};
use std::{fs, os::unix::fs::PermissionsExt, path::Path};

pub(super) const FAKE_NODE: &str = r#"#!/bin/sh
set -eu
test "$2" = '--client'
test "$4" = '--out'
client="$3"
out="$5"
mkdir -p "$out/assets"
cp -R "$client/assets/." "$out/assets/"
snapshot="$(cat)"
printf '%s' "$snapshot" > "$out/snapshot.json"
printf '<html>new release</html>' > "$out/index.html"
printf '<rss/>' > "$out/feed.xml"
printf '<urlset/>' > "$out/sitemap.xml"
pages=1
if printf '%s' "$snapshot" | grep -q '"slug": "visible-post"'; then
  mkdir -p "$out/posts/visible-post"
  printf '<html>visible post</html>' > "$out/posts/visible-post/index.html"
  pages=2
fi
printf '{"pages":%s,"warnings":0}\n' "$pages"
"#;

pub(crate) fn write_node(path: &Path, body: &str) {
    fs::write(path, body).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
}

pub(super) fn cached_node(generation: u64) -> String {
    let suffix = r#"shift 5
cache=''
cache_out=''
previous=''
while test "$#" -gt 0; do
  case "$1" in
--cache) cache="$2" ;;
--cache-out) cache_out="$2" ;;
--previous) previous="$2" ;;
*) exit 10 ;;
  esac
  shift 2
done
test "$cache" = "$PWD/.render-cache.json"
case "$cache_out" in "$PWD"/.render-cache-next-*) ;; *) exit 11 ;; esac
if test -d "$PWD/dist"; then
  test "$previous" = "$PWD/dist"
else
  test -z "$previous"
fi
printf '{"generation":GENERATION}' > "$cache_out"
printf '{"pages":%s,"warnings":0,"rendered":3,"reused":0,"removed":1}\n' "$pages"
"#;
    FAKE_NODE.replace(
        "printf '{\"pages\":%s,\"warnings\":0}\\n' \"$pages\"",
        &suffix.replace("GENERATION", &generation.to_string()),
    )
}

pub(super) fn assert_no_cache_candidates(web_dir: &Path) {
    assert!(fs::read_dir(web_dir).unwrap().all(|entry| !entry
        .unwrap()
        .file_name()
        .to_string_lossy()
        .starts_with(".render-cache-next-")));
}

pub(crate) async fn fixture() -> (tempfile::TempDir, PublishConfig, sqlx::SqlitePool) {
    let directory = tempfile::Builder::new()
        .prefix("monoblog publisher test ")
        .tempdir()
        .unwrap();
    let web_dir = directory.path().join("web");
    fs::create_dir_all(web_dir.join("build/client/assets")).unwrap();
    fs::create_dir_all(web_dir.join("build/client/.vite")).unwrap();
    fs::create_dir_all(web_dir.join("build/server")).unwrap();
    fs::write(
        web_dir.join("build/client/assets/main-current.js"),
        "compiled asset",
    )
    .unwrap();
    fs::write(
        web_dir.join("build/client/.vite/manifest.json"),
        "deployment-only manifest",
    )
    .unwrap();
    fs::write(
        web_dir.join("build/server/render.mjs"),
        "compiled renderer placeholder",
    )
    .unwrap();
    let node_bin = directory.path().join("fake-node");
    write_node(&node_bin, FAKE_NODE);
    let database_url = format!("sqlite:{}", directory.path().join("content.db").display());
    let pool = db::connect(&database_url).await.unwrap();
    let config = PublishConfig {
        web_dir,
        database_url,
        node_bin,
        sync_cmd: None,
        s3_bucket: None,
        purge_cmd: None,
    };
    (directory, config, pool)
}

pub(super) async fn visible_post(pool: &sqlx::SqlitePool) -> i64 {
    posts::create_post(
        pool,
        &NewPost {
            title: "Visible post".into(),
            slug: Some("visible-post".into()),
            status: Some("published".into()),
            content_md: Some("Published body".into()),
            summary: None,
            cover_url: None,
            category_id: None,
            tags: None,
            comments_enabled: None,
            is_page: None,
            nav_order: None,
        },
    )
    .await
    .unwrap()
    .id
}
