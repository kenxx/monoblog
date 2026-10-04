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
use hmac::{Hmac, Mac};
use rand::RngCore;
use sha2::{Digest, Sha256};

/// 预签名有效期：15 分钟。
pub const PRESIGN_EXPIRES_SECS: u64 = 900;

/// S3 连接配置（由环境变量读取）。
#[derive(Debug, Clone)]
pub struct S3Config {
    pub bucket: String,
    pub region: String,
    pub access_key: String,
    pub secret_key: String,
    pub endpoint: Option<String>,
    pub public_base: String,
}

impl S3Config {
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
        let endpoint = std::env::var("S3_ENDPOINT").ok().filter(|s| !s.trim().is_empty());
        let public_base = std::env::var("S3_PUBLIC_BASE")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("https://{bucket}.s3.{region}.amazonaws.com"));
        Ok(S3Config {
            bucket,
            region,
            access_key,
            secret_key,
            endpoint,
            public_base: public_base.trim_end_matches('/').to_string(),
        })
    }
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
    let mut bytes = [0u8; 8];
    rand::thread_rng().fill_bytes(&mut bytes);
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
    let ext = clean(ext);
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
    let now = chrono::Utc::now();
    format!(
        "media/{}/{}/{}-{}",
        now.format("%Y"),
        now.format("%m"),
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
pub fn presign_put(cfg: &S3Config, key: &str, content_type: &str) -> PresignedPut {
    presign_put_with_expiry(cfg, key, content_type, PRESIGN_EXPIRES_SECS)
}

fn presign_put_with_expiry(
    cfg: &S3Config,
    key: &str,
    content_type: &str,
    expires_secs: u64,
) -> PresignedPut {
    let now = chrono::Utc::now();
    let amz_date = now.format("%Y%m%dT%H%M%SZ").to_string();
    let date_stamp = now.format("%Y%m%d").to_string();
    let credential_scope = format!("{}/{}/s3/aws4_request", date_stamp, cfg.region);
    let credential = format!("{}/{}", cfg.access_key, credential_scope);

    // host 与 URL 基址：默认 virtual-hosted-style；自定义 endpoint 时用 path-style。
    let (host, base_url) = match &cfg.endpoint {
        Some(ep) => {
            let ep = ep.trim_end_matches('/');
            let host = ep
                .trim_start_matches("https://")
                .trim_start_matches("http://");
            let host = host.split('/').next().unwrap_or(host).to_string();
            (
                host,
                format!("{}/{}/{}", ep, cfg.bucket, encode_key_path(key)),
            )
        }
        None => {
            let host = format!("{}.s3.{}.amazonaws.com", cfg.bucket, cfg.region);
            let base_url = format!("https://{host}/{}", encode_key_path(key));
            (host, base_url)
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
        "PUT\n/{}\n{}\n{}\n{}\nUNSIGNED-PAYLOAD",
        encode_key_path(key),
        canonical_qs,
        canonical_headers,
        signed_headers,
    );
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{credential_scope}\n{}",
        sha256_hex(canonical_request.as_bytes())
    );

    let k_date = hmac_sha256(format!("AWS4{}", cfg.secret_key).as_bytes(), date_stamp.as_bytes());
    let k_region = hmac_sha256(&k_date, cfg.region.as_bytes());
    let k_service = hmac_sha256(&k_region, b"s3");
    let k_signing = hmac_sha256(&k_service, b"aws4_request");
    let signature = hex::encode(hmac_sha256(&k_signing, string_to_sign.as_bytes()));

    PresignedPut {
        upload_url: format!("{base_url}?{canonical_qs}&X-Amz-Signature={signature}"),
        key: key.to_string(),
        public_url: format!("{}/{}", cfg.public_base, encode_key_path(key)),
        expires_in: expires_secs,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_config() -> S3Config {
        S3Config {
            bucket: "my-bucket".into(),
            region: "us-east-1".into(),
            access_key: "AKIAIOSFODNN7EXAMPLE".into(),
            secret_key: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY".into(),
            endpoint: None,
            public_base: "https://my-bucket.s3.us-east-1.amazonaws.com".into(),
        }
    }

    #[test]
    fn key_layouts() {
        let k = media_key("pic.png");
        assert!(k.starts_with("media/"), "{k}");
        assert!(k.ends_with("-pic.png"), "{k}");
        // media/YYYY/MM/<16hex>-<filename>
        let parts: Vec<&str> = k.split('/').collect();
        assert_eq!(parts.len(), 4);
        assert_eq!(parts[1].len(), 4); // YYYY
        assert_eq!(parts[2].len(), 2); // MM

        let k = album_key("trip-2026", "a b.jpg");
        assert!(k.starts_with("album/trip-2026/"), "{k}");
        assert!(k.ends_with("-a_b.jpg"), "{k}");

        // 两次生成的随机部分不同
        assert_ne!(media_key("x.png"), media_key("x.png"));
    }

    #[test]
    fn sanitize_cases() {
        assert_eq!(sanitize_filename("pic.png"), "pic.png");
        assert_eq!(sanitize_filename("/etc/passwd"), "passwd");
        assert_eq!(sanitize_filename("a b@c.png"), "a_b_c.png");
        assert_eq!(sanitize_filename("中文名.jpg"), "file.jpg");
        assert_eq!(sanitize_filename("..."), "file");
        assert_eq!(sanitize_filename(""), "file");
        assert_eq!(sanitize_filename("no-ext"), "no-ext");
    }

    #[test]
    fn presign_structure() {
        let cfg = test_config();
        let p = presign_put(&cfg, "media/2026/10/ab12-pic.png", "image/png");
        assert!(p.upload_url.starts_with(
            "https://my-bucket.s3.us-east-1.amazonaws.com/media/2026/10/ab12-pic.png?"
        ));
        for param in [
            "X-Amz-Algorithm=AWS4-HMAC-SHA256",
            "X-Amz-Credential=",
            "X-Amz-Date=",
            "X-Amz-Expires=900",
            "X-Amz-SignedHeaders=content-type%3Bhost",
            "X-Amz-Signature=",
        ] {
            assert!(p.upload_url.contains(param), "missing {param}");
        }
        // credential scope 中的 / 必须编码
        assert!(p.upload_url.contains("X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F"));
        // content-type 签进 header，要求上传时原样携带
        assert_eq!(p.expires_in, 900);
        assert_eq!(
            p.public_url,
            "https://my-bucket.s3.us-east-1.amazonaws.com/media/2026/10/ab12-pic.png"
        );
        // 签名是 64 位 hex
        let sig = p.upload_url.split("X-Amz-Signature=").nth(1).unwrap();
        assert_eq!(sig.len(), 64);
        assert!(sig.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn presign_custom_endpoint_path_style() {
        let mut cfg = test_config();
        cfg.endpoint = Some("https://minio.example:9000".into());
        let p = presign_put(&cfg, "media/2026/10/a.png", "image/png");
        assert!(p.upload_url.starts_with("https://minio.example:9000/my-bucket/media/2026/10/a.png?"));
    }

    #[test]
    fn missing_env_is_clear_error() {
        // 确保测试环境里没有 S3 凭证（其他测试不设置它们）
        for v in ["S3_BUCKET", "S3_ACCESS_KEY", "S3_SECRET_KEY"] {
            std::env::remove_var(v);
        }
        std::env::remove_var("S3_ENDPOINT");
        match S3Config::from_env() {
            Err(Error::S3NotConfigured(msg)) => assert!(msg.contains("S3_BUCKET"), "{msg}"),
            other => panic!("expected S3NotConfigured, got {other:?}"),
        }
    }
}
