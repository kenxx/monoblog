//! S3 上传签名：手工实现 SigV4 presigned PUT URL（不引入 aws-sdk）。
//!
//! 环境变量：
//! - `S3_BUCKET`（必填）、`S3_REGION`（默认 `us-east-1`）、
//! - `S3_ACCESS_KEY` / `S3_SECRET_KEY`（必填）、
//! - `S3_ENDPOINT`（可选，兼容 S3 协议的自建服务，此时用 path-style）、
//! - `S3_PUBLIC_BASE`（可选，默认 `https://{bucket}.s3.{region}.amazonaws.com`）。
//!
//! key 布局：文章素材 `media/YYYY/MM/<randhex>-<filename>`；
//! 相册照片 `album/<album-slug>/<randhex>-<filename>`。

use crate::Error;
use hmac::{Hmac, KeyInit, Mac};
use sha2::{Digest, Sha256};
use url::Url;

/// 预签名有效期：15 分钟。
pub const PRESIGN_EXPIRES_SECS: u64 = 900;

/// S3 连接配置。管理后台配置与兼容的环境变量使用同一套验证。
#[derive(Clone)]
pub struct S3Config {
    pub bucket: String,
    pub region: String,
    pub access_key: String,
    pub secret_key: String,
    pub endpoint: Option<String>,
    pub public_base: String,
}

impl std::fmt::Debug for S3Config {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("S3Config")
            .field("bucket", &self.bucket)
            .field("region", &self.region)
            .field("access_key", &"[redacted]")
            .field("secret_key", &"[redacted]")
            .field("endpoint", &self.endpoint)
            .field("public_base", &self.public_base)
            .finish()
    }
}

impl S3Config {
    pub fn new(
        bucket: String,
        region: String,
        access_key: String,
        secret_key: String,
        endpoint: Option<String>,
        public_base: String,
    ) -> Result<Self, Error> {
        let endpoint = endpoint.filter(|value| !value.trim().is_empty());
        let public_base = if public_base.trim().is_empty() {
            match &endpoint {
                Some(ep) => format!("{}/{bucket}", ep.trim_end_matches('/')),
                None if bucket.contains('.') => {
                    format!("https://s3.{region}.amazonaws.com/{bucket}")
                }
                None => format!("https://{bucket}.s3.{region}.amazonaws.com"),
            }
        } else {
            public_base
        };
        let cfg = Self {
            bucket,
            region,
            access_key,
            secret_key,
            endpoint,
            public_base: public_base.trim_end_matches('/').to_string(),
        };
        cfg.validate()?;
        Ok(cfg)
    }

    /// 从环境变量读取；缺必填项时返回 [`Error::S3NotConfigured`]（API 层转 503）。
    pub fn from_env() -> Result<Self, Error> {
        let bucket = std::env::var("S3_BUCKET")
            .map_err(|_| Error::S3NotConfigured("S3_BUCKET is not set".into()))?;
        if bucket.trim().is_empty() {
            return Err(Error::S3NotConfigured("S3_BUCKET is empty".into()));
        }
        let access_key = std::env::var("S3_ACCESS_KEY")
            .map_err(|_| Error::S3NotConfigured("S3_ACCESS_KEY is not set".into()))?;
        let secret_key = std::env::var("S3_SECRET_KEY")
            .map_err(|_| Error::S3NotConfigured("S3_SECRET_KEY is not set".into()))?;
        let region = std::env::var("S3_REGION").unwrap_or_else(|_| "us-east-1".into());
        let endpoint = std::env::var("S3_ENDPOINT")
            .ok()
            .filter(|s| !s.trim().is_empty());
        let public_base = std::env::var("S3_PUBLIC_BASE").unwrap_or_default();
        Self::new(
            bucket,
            region,
            access_key,
            secret_key,
            endpoint,
            public_base,
        )
    }

    fn validate(&self) -> Result<(), Error> {
        validate_fields(
            &self.bucket,
            &self.region,
            self.endpoint.as_deref(),
            &self.public_base,
            false,
        )?;
        validate_credentials(&self.access_key, &self.secret_key, false)?;
        Ok(())
    }
}

pub(crate) fn validate_credentials(
    access_key: &str,
    secret_key: &str,
    allow_empty: bool,
) -> Result<(), Error> {
    for value in [access_key, secret_key] {
        if !allow_empty && value.trim().is_empty() {
            return Err(Error::S3NotConfigured(
                "S3 credentials must not be empty".into(),
            ));
        }
        if value.len() > 1024 || value.chars().any(char::is_control) {
            return Err(Error::S3NotConfigured(
                "S3 credentials must have no control characters and at most 1024 bytes".into(),
            ));
        }
    }
    Ok(())
}

pub(crate) fn validate_fields(
    bucket: &str,
    region: &str,
    endpoint: Option<&str>,
    public_base: &str,
    allow_empty: bool,
) -> Result<(), Error> {
    let valid_bucket = (3..=63).contains(&bucket.len())
        && bucket
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'.'));
    if !(valid_bucket || allow_empty && bucket.is_empty()) {
        return Err(Error::S3NotConfigured("invalid S3_BUCKET".into()));
    }
    if !(allow_empty && region.is_empty())
        && (region.is_empty()
            || !region
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'))
    {
        return Err(Error::S3NotConfigured("invalid S3_REGION".into()));
    }
    if let Some(endpoint) = endpoint {
        parse_base_url(endpoint, "S3_ENDPOINT")?;
    }
    if !allow_empty || !public_base.is_empty() {
        parse_base_url(public_base, "S3_PUBLIC_BASE")?;
    }
    Ok(())
}

fn parse_base_url(value: &str, name: &str) -> Result<Url, Error> {
    let url = Url::parse(value)
        .map_err(|_| Error::S3NotConfigured(format!("{name} must be an absolute HTTP(S) URL")))?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(Error::S3NotConfigured(format!(
            "{name} must be an HTTP(S) URL without credentials, query or fragment"
        )));
    }
    Ok(url)
}

/// 预签名结果。
#[derive(Debug, Clone)]
pub struct PresignedPut {
    pub upload_url: String,
    pub key: String,
    pub public_url: String,
    pub expires_in: u64,
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("hmac accepts any key length");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}

fn sha256_hex(data: &[u8]) -> String {
    hex::encode(Sha256::digest(data))
}

/// RFC3986 百分号编码（AWS SigV4 要求 `~` 不编码）。
fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(*b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// 对 key 按 path segment 编码（保留 `/`）。
fn encode_key_path(key: &str) -> String {
    key.split('/')
        .map(percent_encode)
        .collect::<Vec<_>>()
        .join("/")
}

/// 生成 8 字节随机数的 hex（16 个 hex 字符）。
fn rand_hex() -> String {
    let bytes: [u8; 8] = rand::random();
    hex::encode(bytes)
}

/// 文件名清洗：只保留 ASCII 字母数字与 `-_`（扩展名保留），其余换成 `_`；
/// 超长截断；清洗后为空回退 `file`。
pub fn sanitize_filename(filename: &str) -> String {
    let base = filename
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(filename)
        .trim();
    let (stem, ext) = match base.rfind('.') {
        Some(i) if i > 0 && i < base.len() - 1 => (&base[..i], &base[i + 1..]),
        _ => (base, ""),
    };
    fn clean(s: &str) -> String {
        s.chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || matches!(c, '-' | '_') {
                    c
                } else {
                    '_'
                }
            })
            .collect::<String>()
            .trim_matches('_')
            .to_string()
    }
    let mut stem = clean(stem);
    stem.truncate(60);
    let mut ext = clean(ext);
    ext.truncate(16);
    let name = match (stem.is_empty(), ext.is_empty()) {
        (true, true) => "file".to_string(),
        (true, false) => format!("file.{ext}"),
        (false, true) => stem,
        (false, false) => format!("{stem}.{ext}"),
    };
    name
}

/// 文章素材 key：`media/YYYY/MM/<randhex>-<filename>`。
pub fn media_key(filename: &str) -> String {
    let now = crate::clock::now();
    format!(
        "media/{:04}/{:02}/{}-{}",
        now.year(),
        u8::from(now.month()),
        rand_hex(),
        sanitize_filename(filename)
    )
}

/// 相册照片 key：`album/<album-slug>/<randhex>-<filename>`。
pub fn album_key(album_slug: &str, filename: &str) -> String {
    format!(
        "album/{}/{}-{}",
        album_slug,
        rand_hex(),
        sanitize_filename(filename)
    )
}

/// 生成 PUT 预签名 URL。content-type 会被签进 SignedHeaders，
/// 上传时浏览器必须原样携带该 header。
pub fn presign_put(cfg: &S3Config, key: &str, content_type: &str) -> Result<PresignedPut, Error> {
    presign_put_at(
        cfg,
        key,
        content_type,
        PRESIGN_EXPIRES_SECS,
        crate::clock::now(),
    )
}

fn presign_put_at(
    cfg: &S3Config,
    key: &str,
    content_type: &str,
    expires_secs: u64,
    now: time::OffsetDateTime,
) -> Result<PresignedPut, Error> {
    cfg.validate()?;
    if key.is_empty() || key.len() > 1024 || key.split('/').any(|p| matches!(p, "." | "..")) {
        return Err(Error::InvalidInput("invalid S3 object key".into()));
    }
    if content_type.is_empty()
        || content_type.len() > 255
        || !content_type
            .bytes()
            .all(|b| b.is_ascii() && (!b.is_ascii_control() || b == b'\t'))
    {
        return Err(Error::InvalidInput("invalid content_type".into()));
    }
    let content_type = content_type
        .split_ascii_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if content_type.is_empty() {
        return Err(Error::InvalidInput("invalid content_type".into()));
    }
    let now = now.to_offset(time::UtcOffset::UTC);
    let date_stamp = format!(
        "{:04}{:02}{:02}",
        now.year(),
        u8::from(now.month()),
        now.day()
    );
    let amz_date = format!(
        "{date_stamp}T{:02}{:02}{:02}Z",
        now.hour(),
        now.minute(),
        now.second()
    );
    let credential_scope = format!("{}/{}/s3/aws4_request", date_stamp, cfg.region);
    let credential = format!("{}/{}", cfg.access_key, credential_scope);

    // host 与 URL 基址：默认 virtual-hosted-style；自定义 endpoint 时用 path-style。
    let (host, base_url, canonical_uri) = match &cfg.endpoint {
        Some(ep) => {
            let ep = parse_base_url(ep, "S3_ENDPOINT")?;
            let canonical_uri = format!(
                "{}/{}/{}",
                ep.path().trim_end_matches('/'),
                percent_encode(&cfg.bucket),
                encode_key_path(key)
            );
            let origin = ep.origin().ascii_serialization();
            (
                origin.split_once("://").unwrap().1.to_owned(),
                format!("{origin}{canonical_uri}"),
                canonical_uri,
            )
        }
        None => {
            let (host, canonical_uri) = if cfg.bucket.contains('.') {
                (
                    format!("s3.{}.amazonaws.com", cfg.region),
                    format!("/{}/{}", cfg.bucket, encode_key_path(key)),
                )
            } else {
                (
                    format!("{}.s3.{}.amazonaws.com", cfg.bucket, cfg.region),
                    format!("/{}", encode_key_path(key)),
                )
            };
            let base_url = format!("https://{host}{canonical_uri}");
            (host, base_url, canonical_uri)
        }
    };

    let signed_headers = "content-type;host";
    // 按参数名排序的 canonical query string。
    let canonical_qs = format!(
        "X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential={}&X-Amz-Date={}&X-Amz-Expires={}&X-Amz-SignedHeaders={}",
        percent_encode(&credential),
        percent_encode(&amz_date),
        expires_secs,
        percent_encode(signed_headers),
    );

    let canonical_headers = format!("content-type:{content_type}\nhost:{host}\n");
    let canonical_request = format!(
        "PUT\n{}\n{}\n{}\n{}\nUNSIGNED-PAYLOAD",
        canonical_uri, canonical_qs, canonical_headers, signed_headers,
    );
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{credential_scope}\n{}",
        sha256_hex(canonical_request.as_bytes())
    );

    let k_date = hmac_sha256(
        format!("AWS4{}", cfg.secret_key).as_bytes(),
        date_stamp.as_bytes(),
    );
    let k_region = hmac_sha256(&k_date, cfg.region.as_bytes());
    let k_service = hmac_sha256(&k_region, b"s3");
    let k_signing = hmac_sha256(&k_service, b"aws4_request");
    let signature = hex::encode(hmac_sha256(&k_signing, string_to_sign.as_bytes()));

    Ok(PresignedPut {
        upload_url: format!("{base_url}?{canonical_qs}&X-Amz-Signature={signature}"),
        key: key.to_string(),
        public_url: format!(
            "{}/{}",
            cfg.public_base.trim_end_matches('/'),
            encode_key_path(key)
        ),
        expires_in: expires_secs,
    })
}

#[cfg(test)]
mod tests;
