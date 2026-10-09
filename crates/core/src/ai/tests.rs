use super::*;
use crate::db;

async fn test_pool() -> (SqlitePool, tempfile::TempDir) {
    let directory = tempfile::tempdir().unwrap();
    let pool = db::connect(&format!("sqlite:{}/test.db", directory.path().display()))
        .await
        .unwrap();
    (pool, directory)
}

fn configured() -> AiSettingsInput {
    AiSettingsInput {
        enabled: true,
        provider: AiProvider::Openai,
        base_url: String::new(),
        model: "test-model".into(),
        temperature: 0.7,
        max_output_tokens: 4096,
        searxng_url: "http://127.0.0.1:8080/".into(),
        api_key: Some("private-model-key".into()),
        clear_api_key: false,
    }
}

#[tokio::test]
async fn default_is_disabled_and_views_hide_credentials() {
    let (pool, _directory) = test_pool().await;
    let default = get(&pool).await.unwrap();
    assert!(!default.enabled);
    assert!(!default.api_key_set);
    assert_eq!(default.temperature, 0.7);
    assert_eq!(default.max_output_tokens, 4096);
    let input = configured();
    let view = save(&pool, &input).await.unwrap();
    assert!(view.enabled && view.api_key_set);
    assert_eq!(view.searxng_url, "http://127.0.0.1:8080");
    assert!(!serde_json::to_string(&view)
        .unwrap()
        .contains("private-model-key"));
    let stored = load(&pool).await.unwrap();
    assert!(!format!("{stored:?} {input:?}").contains("private-model-key"));
    assert_eq!(stored.worker_config()["api_key"], "private-model-key");
}

#[tokio::test]
async fn blank_key_is_preserved_but_endpoint_changes_cannot_reuse_it() {
    let (pool, _directory) = test_pool().await;
    let mut input = configured();
    save(&pool, &input).await.unwrap();
    input.api_key = Some(" ".into());
    input.model = "other-model".into();
    assert!(save(&pool, &input).await.unwrap().api_key_set);
    input.base_url = "https://other-provider.example/v1".into();
    assert!(matches!(
        save(&pool, &input).await,
        Err(Error::InvalidInput(_))
    ));
    assert_eq!(get(&pool).await.unwrap().base_url, "");
    input.api_key = Some("new-key".into());
    save(&pool, &input).await.unwrap();
    input.provider = AiProvider::Anthropic;
    input.api_key = None;
    assert!(save(&pool, &input).await.is_err());
    input.enabled = false;
    input.clear_api_key = true;
    assert!(!save(&pool, &input).await.unwrap().api_key_set);
    assert_eq!(load(&pool).await.unwrap().worker_config()["api_key"], "");
}

#[tokio::test]
async fn custom_local_models_can_run_without_keys_and_urls_cannot_embed_credentials() {
    let (pool, _directory) = test_pool().await;
    let mut input = configured();
    input.provider = AiProvider::OpenaiCompatible;
    input.base_url = "http://127.0.0.1:11434/v1".into();
    input.api_key = None;
    let view = save(&pool, &input).await.unwrap();
    assert!(view.enabled && !view.api_key_set);
    for value in [
        "https://key:secret@host.example/v1",
        "https://host.example/?key=secret",
        "https://host.example/#secret",
        "file:///tmp/secret",
    ] {
        input.base_url = value.into();
        let error = save(&pool, &input).await.unwrap_err().to_string();
        assert!(!error.contains("secret"));
    }
}

#[tokio::test]
async fn invalid_settings_do_not_overwrite_saved_configuration() {
    let (pool, _directory) = test_pool().await;
    let input = configured();
    save(&pool, &input).await.unwrap();
    for temperature in [-0.1, 2.1, f64::INFINITY] {
        let mut invalid = input.clone();
        invalid.temperature = temperature;
        assert!(save(&pool, &invalid).await.is_err());
    }
    for tokens in [0, 32769] {
        let mut invalid = input.clone();
        invalid.max_output_tokens = tokens;
        assert!(save(&pool, &invalid).await.is_err());
    }
    assert_eq!(get(&pool).await.unwrap().temperature, 0.7);
    assert_eq!(get(&pool).await.unwrap().max_output_tokens, 4096);
}
