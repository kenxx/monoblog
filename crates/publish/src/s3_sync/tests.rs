use super::*;
use crate::tests::support::{fixture, write_node};
use monoblog_core::storage::S3SettingsInput;

fn input() -> S3SettingsInput {
    S3SettingsInput {
        enabled: true,
        bucket: "backend-bucket".into(),
        region: "eu-west-1".into(),
        endpoint: "https://objects.example.test/storage".into(),
        public_base: "https://cdn.example.test".into(),
        sync_site: false,
        access_key: Some("backend-access-key".into()),
        secret_key: Some("backend-secret-key".into()),
        clear_credentials: false,
    }
}

#[tokio::test]
async fn stored_configuration_controls_opt_in_sync_and_suppresses_legacy_bucket() {
    let (_dir, mut config, pool) = fixture().await;
    config.s3_bucket = Some("legacy-bucket".into());
    assert!(
        matches!(resolve_s3_sync(&config, &pool).await.unwrap(), Some(S3Sync::Legacy(bucket)) if bucket == "legacy-bucket")
    );
    let mut settings = input();
    storage::save(&pool, &settings).await.unwrap();
    assert!(
        resolve_s3_sync(&config, &pool).await.unwrap().is_none(),
        "uploads alone must not enable site sync"
    );
    settings.sync_site = true;
    storage::save(&pool, &settings).await.unwrap();
    let target = resolve_s3_sync(&config, &pool).await.unwrap().unwrap();
    assert!(matches!(target, S3Sync::Managed(s3) if s3.bucket == "backend-bucket"));
    config.sync_cmd = Some("custom sync".into());
    assert!(resolve_s3_sync(&config, &pool).await.unwrap().is_none());
    config.sync_cmd = None;
    settings.enabled = false;
    settings.sync_site = false;
    storage::save(&pool, &settings).await.unwrap();
    assert!(
        resolve_s3_sync(&config, &pool).await.unwrap().is_none(),
        "disabled database configuration must suppress environment sync"
    );
    monoblog_core::settings::set_setting(&pool, "storage:s3", "broken configuration")
        .await
        .unwrap();
    assert!(resolve_s3_sync(&config, &pool).await.is_err());
    config.sync_cmd = Some("custom sync".into());
    assert!(resolve_s3_sync(&config, &pool).await.unwrap().is_none());
}

#[cfg(unix)]
#[tokio::test]
async fn managed_credentials_reach_only_the_sync_child_and_errors_do_not_echo_them() {
    let (directory, config, pool) = fixture().await;
    let mut settings = input();
    settings.sync_site = true;
    storage::save(&pool, &settings).await.unwrap();
    let target = resolve_s3_sync(&config, &pool).await.unwrap().unwrap();
    let program = directory.path().join("fake-aws");
    let log = directory.path().join("child-record");
    write_node(
        &program,
        r#"#!/bin/sh
set -eu
test -z "${AWS_SESSION_TOKEN:-}"
test "$AWS_IGNORE_CONFIGURED_ENDPOINT_URLS" = true
printf '%s\n' "$@" "$AWS_ACCESS_KEY_ID" "$AWS_SECRET_ACCESS_KEY" > "$CHILD_RECORD"
"#,
    );
    let mut command = s3_command(program.as_os_str(), &config, &config.web_dir, &target);
    command.env("CHILD_RECORD", &log);
    execute(command).await.unwrap();
    let record = std::fs::read_to_string(&log).unwrap();
    for value in [
        "s3://backend-bucket/site/",
        "eu-west-1",
        "https://objects.example.test/storage",
        "backend-access-key",
        "backend-secret-key",
    ] {
        assert!(record.contains(value));
    }
    assert!(
        !config.web_dir.join("dist").exists(),
        "command test must not publish content"
    );
    write_node(
        &program,
        r#"#!/bin/sh
printf '%s\n' "$AWS_ACCESS_KEY_ID" "$AWS_SECRET_ACCESS_KEY" >&2
exit 7
"#,
    );
    let error = execute(s3_command(
        program.as_os_str(),
        &config,
        &config.web_dir,
        &target,
    ))
    .await
    .unwrap_err()
    .to_string();
    assert!(error.contains("S3 sync failed"));
    assert!(!error.contains("backend-access-key"));
    assert!(!error.contains("backend-secret-key"));
}

#[tokio::test]
async fn staged_s3_and_pointer_use_separate_objects_without_legacy_deletion() {
    let (_dir, config, _pool) = fixture().await;
    let target = S3Sync::Legacy("test-only-bucket".into());
    let stage = versioned_stage_command(
        OsStr::new("fake-aws"),
        &config,
        &config.web_dir,
        &target,
        "release-example",
    );
    let promote = versioned_pointer_command(
        OsStr::new("fake-aws"),
        &config,
        &config.web_dir.join("private-manifest"),
        &target,
    );
    let args = |command: &Command| {
        command
            .as_std()
            .get_args()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect::<Vec<_>>()
    };
    let staged = args(&stage);
    assert_eq!(staged[1], "sync");
    assert_eq!(
        staged[3],
        "s3://test-only-bucket/site-releases/release-example/"
    );
    assert!(!staged.iter().any(|arg| arg == "--delete"));
    let switched = args(&promote);
    assert_eq!(switched[1], "cp");
    assert_eq!(switched[3], "s3://test-only-bucket/site-current.json");
    assert!(switched.iter().any(|arg| arg == "no-cache"));
}
