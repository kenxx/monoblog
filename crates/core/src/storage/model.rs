use crate::{
    s3::{self, S3Config},
    Error,
};
use serde::{Deserialize, Serialize};

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct S3SettingsInput {
    pub enabled: bool,
    pub bucket: String,
    pub region: String,
    pub endpoint: String,
    pub public_base: String,
    #[serde(default)]
    pub sync_site: bool,
    pub access_key: Option<String>,
    pub secret_key: Option<String>,
    #[serde(default)]
    pub clear_credentials: bool,
}

impl std::fmt::Debug for S3SettingsInput {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("S3SettingsInput")
            .field("enabled", &self.enabled)
            .field("sync_site", &self.sync_site)
            .field("credentials", &"[redacted]")
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct S3SettingsView {
    pub enabled: bool,
    pub bucket: String,
    pub region: String,
    pub endpoint: String,
    pub public_base: String,
    pub sync_site: bool,
    pub access_key_set: bool,
    pub secret_key_set: bool,
    pub source: &'static str,
}

/// 凭证只通过内部持久化结构序列化，不提供可直接用于 HTTP 响应的 Serialize。
#[derive(Clone)]
pub struct StoredS3Settings {
    pub enabled: bool,
    pub sync_site: bool,
    bucket: String,
    region: String,
    endpoint: String,
    public_base: String,
    access_key: String,
    secret_key: String,
}

impl std::fmt::Debug for StoredS3Settings {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("StoredS3Settings")
            .field("enabled", &self.enabled)
            .field("sync_site", &self.sync_site)
            .field("credentials", &"[redacted]")
            .finish_non_exhaustive()
    }
}

#[derive(Serialize, Deserialize)]
struct SavedSettings {
    enabled: bool,
    #[serde(default)]
    sync_site: bool,
    bucket: String,
    region: String,
    endpoint: String,
    public_base: String,
    access_key: String,
    secret_key: String,
}

impl StoredS3Settings {
    pub fn to_config(&self) -> Result<S3Config, Error> {
        if !self.enabled {
            return Err(Error::S3NotConfigured("S3 storage is disabled".into()));
        }
        S3Config::new(
            self.bucket.clone(),
            self.region.clone(),
            self.access_key.clone(),
            self.secret_key.clone(),
            (!self.endpoint.is_empty()).then(|| self.endpoint.clone()),
            self.public_base.clone(),
        )
    }

    pub(super) fn from_env() -> Self {
        let value = |name| std::env::var(name).unwrap_or_default();
        let bucket = value("S3_BUCKET").trim().to_string();
        let enabled = !bucket.is_empty();
        Self {
            enabled,
            sync_site: enabled,
            bucket,
            region: std::env::var("S3_REGION").unwrap_or_else(|_| "us-east-1".into()),
            endpoint: value("S3_ENDPOINT").trim().to_string(),
            public_base: value("S3_PUBLIC_BASE").trim().to_string(),
            access_key: value("S3_ACCESS_KEY"),
            secret_key: value("S3_SECRET_KEY"),
        }
    }

    pub(super) fn has_environment(&self) -> bool {
        [
            "S3_BUCKET",
            "S3_REGION",
            "S3_ENDPOINT",
            "S3_PUBLIC_BASE",
            "S3_ACCESS_KEY",
            "S3_SECRET_KEY",
        ]
        .iter()
        .any(|name| std::env::var(name).is_ok_and(|value| !value.trim().is_empty()))
    }

    pub(super) fn view(&self, source: &'static str) -> S3SettingsView {
        S3SettingsView {
            enabled: self.enabled,
            bucket: self.bucket.clone(),
            region: self.region.clone(),
            endpoint: self.endpoint.clone(),
            public_base: self.public_base.clone(),
            sync_site: self.sync_site,
            access_key_set: !self.access_key.trim().is_empty(),
            secret_key_set: !self.secret_key.trim().is_empty(),
            source,
        }
    }

    pub(super) fn validate_fields(&self) -> Result<(), Error> {
        s3::validate_fields(
            &self.bucket,
            &self.region,
            (!self.endpoint.is_empty()).then_some(self.endpoint.as_str()),
            &self.public_base,
            true,
        )
    }

    fn validate(&self) -> Result<(), Error> {
        if self.sync_site && !self.enabled {
            return Err(Error::InvalidInput(
                "sync_site requires enabled S3 storage".into(),
            ));
        }
        s3::validate_credentials(&self.access_key, &self.secret_key, !self.enabled)?;
        if self.enabled {
            self.to_config()?;
        } else {
            self.validate_fields()?;
        }
        Ok(())
    }

    pub(super) fn merge(input: &S3SettingsInput, previous: Self) -> Result<Self, Error> {
        fn provided(value: &Option<String>) -> Option<&str> {
            value.as_deref().map(str::trim).filter(|v| !v.is_empty())
        }
        let access_key = provided(&input.access_key);
        let secret_key = provided(&input.secret_key);
        if input.clear_credentials
            && (input.enabled || access_key.is_some() || secret_key.is_some())
        {
            return Err(Error::InvalidInput(
                "clearing credentials requires disabled S3 and no new credentials".into(),
            ));
        }
        let settings = Self {
            enabled: input.enabled,
            sync_site: input.sync_site,
            bucket: input.bucket.trim().into(),
            region: input.region.trim().into(),
            endpoint: input.endpoint.trim().into(),
            public_base: input.public_base.trim().into(),
            access_key: if input.clear_credentials {
                String::new()
            } else {
                access_key.map(str::to_owned).unwrap_or(previous.access_key)
            },
            secret_key: if input.clear_credentials {
                String::new()
            } else {
                secret_key.map(str::to_owned).unwrap_or(previous.secret_key)
            },
        };
        settings.validate().map_err(|error| match error {
            Error::S3NotConfigured(message) => Error::InvalidInput(message),
            error => error,
        })?;
        Ok(settings)
    }

    pub(super) fn decode(value: &str) -> Result<Self, Error> {
        let saved: SavedSettings = serde_json::from_str(value)
            .map_err(|_| Error::S3NotConfigured("saved S3 settings are invalid".into()))?;
        let settings = Self {
            enabled: saved.enabled,
            sync_site: saved.sync_site,
            bucket: saved.bucket,
            region: saved.region,
            endpoint: saved.endpoint,
            public_base: saved.public_base,
            access_key: saved.access_key,
            secret_key: saved.secret_key,
        };
        settings
            .validate()
            .map_err(|_| Error::S3NotConfigured("saved S3 settings are invalid".into()))?;
        Ok(settings)
    }

    pub(super) fn encode(&self) -> Result<String, Error> {
        let saved = SavedSettings {
            enabled: self.enabled,
            sync_site: self.sync_site,
            bucket: self.bucket.clone(),
            region: self.region.clone(),
            endpoint: self.endpoint.clone(),
            public_base: self.public_base.clone(),
            access_key: self.access_key.clone(),
            secret_key: self.secret_key.clone(),
        };
        serde_json::to_string(&saved)
            .map_err(|_| Error::InvalidInput("could not encode S3 settings".into()))
    }
}
