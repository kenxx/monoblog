use crate::Error;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AiProvider {
    #[default]
    Openai,
    Anthropic,
    Deepseek,
    OpenaiCompatible,
    Openrouter,
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AiSettingsInput {
    pub enabled: bool,
    pub provider: AiProvider,
    pub base_url: String,
    pub model: String,
    pub temperature: f64,
    pub max_output_tokens: u32,
    pub searxng_url: String,
    pub api_key: Option<String>,
    #[serde(default)]
    pub clear_api_key: bool,
}

impl std::fmt::Debug for AiSettingsInput {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AiSettingsInput")
            .field("enabled", &self.enabled)
            .field("provider", &self.provider)
            .field("api_key", &"[redacted]")
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct AiSettingsView {
    pub enabled: bool,
    pub provider: AiProvider,
    pub base_url: String,
    pub model: String,
    pub temperature: f64,
    pub max_output_tokens: u32,
    pub searxng_url: String,
    pub api_key_set: bool,
}

/// 不实现 Serialize，避免配置被误用于 HTTP 响应和内容快照。
#[derive(Clone)]
pub struct StoredAiSettings {
    pub enabled: bool,
    provider: AiProvider,
    base_url: String,
    model: String,
    temperature: f64,
    max_output_tokens: u32,
    searxng_url: String,
    api_key: String,
}

impl std::fmt::Debug for StoredAiSettings {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("StoredAiSettings")
            .field("enabled", &self.enabled)
            .field("provider", &self.provider)
            .field("api_key", &"[redacted]")
            .finish_non_exhaustive()
    }
}

impl Default for StoredAiSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            provider: AiProvider::Openai,
            base_url: String::new(),
            model: String::new(),
            temperature: 0.7,
            max_output_tokens: 4096,
            searxng_url: String::new(),
            api_key: String::new(),
        }
    }
}

#[derive(Serialize, Deserialize)]
struct SavedSettings {
    enabled: bool,
    provider: AiProvider,
    base_url: String,
    model: String,
    temperature: f64,
    max_output_tokens: u32,
    searxng_url: String,
    api_key: String,
}

fn endpoint(value: &str, name: &str) -> Result<String, Error> {
    let value = value.trim();
    if value.is_empty() {
        return Ok(String::new());
    }
    let valid = || {
        Error::InvalidInput(format!(
            "{name} must be an HTTP(S) URL without credentials, query or fragment"
        ))
    };
    if value.len() > 2048 {
        return Err(valid());
    }
    let url = url::Url::parse(value).map_err(|_| valid())?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(valid());
    }
    // 自建模型和 SearXNG 可以在私网；不把 URL 内的用户信息当作凭证保存。
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

impl StoredAiSettings {
    pub(super) fn view(&self) -> AiSettingsView {
        AiSettingsView {
            enabled: self.enabled,
            provider: self.provider,
            base_url: self.base_url.clone(),
            model: self.model.clone(),
            temperature: self.temperature,
            max_output_tokens: self.max_output_tokens,
            searxng_url: self.searxng_url.clone(),
            api_key_set: !self.api_key.is_empty(),
        }
    }

    /// 包含密钥，仅能写入 AI 子进程的 stdin；不可用于响应、日志或环境变量。
    pub fn worker_config(&self) -> Value {
        json!({
            "enabled": self.enabled, "provider": self.provider, "base_url": self.base_url,
            "model": self.model, "temperature": self.temperature,
            "max_output_tokens": self.max_output_tokens, "searxng_url": self.searxng_url,
            "api_key": self.api_key,
        })
    }

    fn validate(&self) -> Result<(), Error> {
        endpoint(&self.base_url, "base_url")?;
        endpoint(&self.searxng_url, "searxng_url")?;
        if !self.temperature.is_finite() || !(0.0..=2.0).contains(&self.temperature) {
            return Err(Error::InvalidInput(
                "temperature must be between 0 and 2".into(),
            ));
        }
        if !(1..=32768).contains(&self.max_output_tokens) {
            return Err(Error::InvalidInput(
                "max_output_tokens must be 1-32768".into(),
            ));
        }
        if self.model.chars().count() > 200 || self.model.chars().any(char::is_control) {
            return Err(Error::InvalidInput(
                "model must be at most 200 characters".into(),
            ));
        }
        if self.api_key.len() > 4096 || self.api_key.chars().any(char::is_control) {
            return Err(Error::InvalidInput("invalid API key".into()));
        }
        if self.enabled
            && (self.model.is_empty()
                || (self.api_key.is_empty() && self.provider != AiProvider::OpenaiCompatible))
        {
            return Err(Error::InvalidInput(
                "enabled AI requires a model and API key".into(),
            ));
        }
        if self.enabled && self.provider == AiProvider::OpenaiCompatible && self.base_url.is_empty()
        {
            return Err(Error::InvalidInput(
                "OpenAI compatible provider requires base_url".into(),
            ));
        }
        Ok(())
    }

    pub(super) fn merge(input: &AiSettingsInput, previous: Self) -> Result<Self, Error> {
        let base_url = endpoint(&input.base_url, "base_url")?;
        let key = input
            .api_key
            .as_deref()
            .map(str::trim)
            .filter(|key| !key.is_empty());
        if input.clear_api_key && key.is_some() {
            return Err(Error::InvalidInput(
                "cannot clear and replace API key together".into(),
            ));
        }
        if !previous.api_key.is_empty()
            && (previous.provider != input.provider || previous.base_url != base_url)
            && key.is_none()
            && !input.clear_api_key
        {
            return Err(Error::InvalidInput(
                "changing provider or base_url requires replacing or clearing the API key".into(),
            ));
        }
        let settings = Self {
            enabled: input.enabled,
            provider: input.provider,
            base_url,
            model: input.model.trim().into(),
            temperature: input.temperature,
            max_output_tokens: input.max_output_tokens,
            searxng_url: endpoint(&input.searxng_url, "searxng_url")?,
            api_key: if input.clear_api_key {
                String::new()
            } else {
                key.map(str::to_owned).unwrap_or(previous.api_key)
            },
        };
        settings.validate()?;
        Ok(settings)
    }

    pub(super) fn decode(value: &str) -> Result<Self, Error> {
        let invalid = || Error::InvalidInput("saved AI settings are invalid".into());
        let saved: SavedSettings = serde_json::from_str(value).map_err(|_| invalid())?;
        let settings = Self {
            enabled: saved.enabled,
            provider: saved.provider,
            base_url: saved.base_url,
            model: saved.model,
            temperature: saved.temperature,
            max_output_tokens: saved.max_output_tokens,
            searxng_url: saved.searxng_url,
            api_key: saved.api_key,
        };
        settings.validate().map_err(|_| invalid())?;
        Ok(settings)
    }

    pub(super) fn encode(&self) -> Result<String, Error> {
        serde_json::to_string(&SavedSettings {
            enabled: self.enabled,
            provider: self.provider,
            base_url: self.base_url.clone(),
            model: self.model.clone(),
            temperature: self.temperature,
            max_output_tokens: self.max_output_tokens,
            searxng_url: self.searxng_url.clone(),
            api_key: self.api_key.clone(),
        })
        .map_err(|_| Error::InvalidInput("could not encode AI settings".into()))
    }
}
