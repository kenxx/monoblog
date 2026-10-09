use super::*;
use crate::{db, test_support::EnvGuard};

async fn test_pool() -> (SqlitePool, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let pool = db::connect(&format!("sqlite:{}/test.db", dir.path().display()))
        .await
        .unwrap();
    (pool, dir)
}

fn input(enabled: bool) -> S3SettingsInput {
    S3SettingsInput {
        enabled,
        bucket: "test-bucket".into(),
        region: "us-east-1".into(),
        endpoint: "https://store.example.test/prefix/".into(),
        public_base: String::new(),
        sync_site: enabled,
        access_key: Some("test-access-key".into()),
        secret_key: Some("test-secret-key".into()),
        clear_credentials: false,
    }
}

fn set_environment(env: &EnvGuard) {
    env.set("S3_BUCKET", "legacy-bucket");
    env.set("S3_ACCESS_KEY", "legacy-access-key");
    env.set("S3_SECRET_KEY", "legacy-secret-key");
}

#[tokio::test]
async fn unconfigured_storage_is_local() {
    let _env = EnvGuard::cleared_s3().await;
    let (pool, _dir) = test_pool().await;
    let view = get(&pool).await.unwrap();
    assert!(!view.enabled);
    assert!(!view.sync_site);
    assert!(!view.access_key_set && !view.secret_key_set);
    assert_eq!(view.source, "none");
    assert!(load_saved(&pool).await.unwrap().is_none());
    assert!(upload_config(&pool).await.unwrap().is_none());
}

#[tokio::test]
async fn saves_config_without_returning_or_debugging_credentials() {
    let _env = EnvGuard::cleared_s3().await;
    let (pool, _dir) = test_pool().await;
    let values = input(true);
    let view = save(&pool, &values).await.unwrap();
    assert_eq!(view.source, "database");
    assert!(view.access_key_set && view.secret_key_set);
    assert!(view.enabled && view.sync_site);
    let saved = load_saved(&pool).await.unwrap().unwrap();
    let config = saved.to_config().unwrap();
    assert_eq!(
        config.public_base,
        "https://store.example.test/prefix/test-bucket"
    );
    let response = serde_json::to_string(&view).unwrap();
    for output in [
        response,
        format!("{values:?}"),
        format!("{saved:?}"),
        format!("{config:?}"),
    ] {
        assert!(!output.contains("test-access-key"));
        assert!(!output.contains("test-secret-key"));
    }
    assert_eq!(get(&pool).await.unwrap().bucket, "test-bucket");
    assert_eq!(
        upload_config(&pool).await.unwrap().unwrap().secret_key,
        "test-secret-key"
    );
}

#[tokio::test]
async fn blank_credentials_preserve_and_explicit_clear_removes_both() {
    let _env = EnvGuard::cleared_s3().await;
    let (pool, _dir) = test_pool().await;
    save(&pool, &input(true)).await.unwrap();
    let mut update = input(true);
    update.access_key = None;
    update.secret_key = Some("   ".into());
    update.sync_site = false;
    save(&pool, &update).await.unwrap();
    let config = upload_config(&pool).await.unwrap().unwrap();
    assert_eq!(config.access_key, "test-access-key");
    assert_eq!(config.secret_key, "test-secret-key");
    assert!(!load_saved(&pool).await.unwrap().unwrap().sync_site);

    update.enabled = false;
    update.clear_credentials = true;
    let view = save(&pool, &update).await.unwrap();
    assert!(!view.access_key_set && !view.secret_key_set);
    assert!(upload_config(&pool).await.unwrap().is_none());
    update.enabled = true;
    update.clear_credentials = false;
    assert!(matches!(
        save(&pool, &update).await,
        Err(Error::InvalidInput(_))
    ));
    assert!(!get(&pool).await.unwrap().enabled);
}

#[tokio::test]
async fn first_save_preserves_legacy_keys_and_database_overrides_environment() {
    let env = EnvGuard::cleared_s3().await;
    set_environment(&env);
    let (pool, _dir) = test_pool().await;
    let legacy = get(&pool).await.unwrap();
    assert_eq!(legacy.source, "environment");
    assert!(legacy.enabled && legacy.sync_site);
    assert_eq!(
        upload_config(&pool).await.unwrap().unwrap().bucket,
        "legacy-bucket"
    );
    let mut values = input(true);
    values.access_key = None;
    values.secret_key = None;
    save(&pool, &values).await.unwrap();
    env.set("S3_ACCESS_KEY", "replacement-env-access");
    env.set("S3_SECRET_KEY", "replacement-env-secret");
    let config = upload_config(&pool).await.unwrap().unwrap();
    assert_eq!(config.bucket, "test-bucket");
    assert_eq!(config.access_key, "legacy-access-key");
    assert_eq!(config.secret_key, "legacy-secret-key");

    values.enabled = false;
    values.sync_site = false;
    save(&pool, &values).await.unwrap();
    assert_eq!(get(&pool).await.unwrap().source, "database");
    assert!(upload_config(&pool).await.unwrap().is_none());
}

#[tokio::test]
async fn invalid_input_does_not_overwrite_and_errors_do_not_echo_values() {
    let _env = EnvGuard::cleared_s3().await;
    let (pool, _dir) = test_pool().await;
    save(&pool, &input(true)).await.unwrap();
    let previous = serde_json::to_string(&get(&pool).await.unwrap()).unwrap();
    let mut invalid = input(true);
    invalid.endpoint = "https://sensitive-access:sensitive-secret@store.example.test".into();
    let error = save(&pool, &invalid).await.unwrap_err();
    assert!(matches!(error, Error::InvalidInput(_)));
    assert!(!error.to_string().contains("sensitive-access"));
    assert!(!error.to_string().contains("sensitive-secret"));
    assert_eq!(
        serde_json::to_string(&get(&pool).await.unwrap()).unwrap(),
        previous
    );

    for case in 0..5 {
        let mut invalid = input(case < 2);
        match case {
            0 => invalid.bucket = "INVALID".into(),
            1 => invalid.clear_credentials = true,
            2 => invalid.sync_site = true,
            3 => invalid.clear_credentials = true,
            4 => invalid.public_base = "javascript:private-secret".into(),
            _ => unreachable!(),
        }
        assert!(matches!(
            save(&pool, &invalid).await,
            Err(Error::InvalidInput(_))
        ));
        assert_eq!(
            serde_json::to_string(&get(&pool).await.unwrap()).unwrap(),
            previous
        );
    }
}

#[tokio::test]
async fn disabled_storage_accepts_empty_fields_and_sync_requires_enabled() {
    let _env = EnvGuard::cleared_s3().await;
    let (pool, _dir) = test_pool().await;
    let mut values = input(false);
    values.bucket.clear();
    values.region.clear();
    values.endpoint.clear();
    values.public_base.clear();
    values.access_key = None;
    values.secret_key = None;
    let view = save(&pool, &values).await.unwrap();
    assert_eq!(view.source, "database");
    assert!(!view.enabled);
    assert!(upload_config(&pool).await.unwrap().is_none());
    values.sync_site = true;
    assert!(matches!(
        save(&pool, &values).await,
        Err(Error::InvalidInput(_))
    ));
}

#[tokio::test]
async fn invalid_explicit_environment_does_not_fall_back_to_local() {
    let env = EnvGuard::cleared_s3().await;
    env.set("S3_BUCKET", "legacy-bucket");
    let (pool, _dir) = test_pool().await;
    assert!(matches!(
        upload_config(&pool).await,
        Err(Error::S3NotConfigured(_))
    ));
    let mut local = input(false);
    local.access_key = None;
    local.secret_key = None;
    save(&pool, &local).await.unwrap();
    assert!(upload_config(&pool).await.unwrap().is_none());
}

#[tokio::test]
async fn concurrent_partial_key_updates_preserve_each_other() {
    let _env = EnvGuard::cleared_s3().await;
    let (pool, _dir) = test_pool().await;
    save(&pool, &input(true)).await.unwrap();
    let mut access = input(true);
    access.access_key = Some("changed-access".into());
    access.secret_key = None;
    let mut secret = input(true);
    secret.access_key = None;
    secret.secret_key = Some("changed-secret".into());
    let (a, b) = tokio::join!(save(&pool, &access), save(&pool, &secret));
    a.unwrap();
    b.unwrap();
    let config = upload_config(&pool).await.unwrap().unwrap();
    assert_eq!(config.access_key, "changed-access");
    assert_eq!(config.secret_key, "changed-secret");
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM settings WHERE key = ?")
        .bind(SETTINGS_KEY)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 1);
}

#[tokio::test]
async fn corrupt_saved_settings_do_not_fall_back_or_echo_json() {
    let env = EnvGuard::cleared_s3().await;
    set_environment(&env);
    let (pool, _dir) = test_pool().await;
    sqlx::query("INSERT INTO settings(key,value) VALUES(?,?)")
        .bind(SETTINGS_KEY)
        .bind("{\"secret_key\":\"sensitive-json-secret\"")
        .execute(&pool)
        .await
        .unwrap();
    let error = upload_config(&pool).await.unwrap_err();
    assert!(matches!(error, Error::S3NotConfigured(_)));
    assert!(!error.to_string().contains("sensitive-json-secret"));
    assert!(!format!("{error:?}").contains("sensitive-json-secret"));
}

#[tokio::test]
async fn copied_key_whitespace_is_trimmed_and_invalid_keys_are_rejected() {
    let _env = EnvGuard::cleared_s3().await;
    let (pool, _dir) = test_pool().await;
    let mut values = input(true);
    values.access_key = Some("  copied-access  ".into());
    values.secret_key = Some("\t copied-secret \n".into());
    save(&pool, &values).await.unwrap();
    let config = upload_config(&pool).await.unwrap().unwrap();
    assert_eq!(config.access_key, "copied-access");
    assert_eq!(config.secret_key, "copied-secret");
    for key in [
        "bad\nsecret".to_string(),
        "bad\0secret".to_string(),
        "x".repeat(1025),
    ] {
        values.secret_key = Some(key.clone());
        let error = save(&pool, &values).await.unwrap_err();
        assert!(matches!(error, Error::InvalidInput(_)));
        assert!(!error.to_string().contains(&key));
        assert_eq!(
            upload_config(&pool).await.unwrap().unwrap().secret_key,
            "copied-secret"
        );
    }
}

#[test]
fn misspelled_configuration_fields_are_rejected() {
    let value = serde_json::json!({
        "enabled": false, "bucket": "", "region": "", "endpoint": "", "public_base": "",
        "sync_site": false, "clear_credential": true,
    });
    assert!(serde_json::from_value::<S3SettingsInput>(value).is_err());
}
