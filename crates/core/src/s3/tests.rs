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
    let p = presign_put(&cfg, "media/2026/10/ab12-pic.png", "image/png").unwrap();
    assert!(p
        .upload_url
        .starts_with("https://my-bucket.s3.us-east-1.amazonaws.com/media/2026/10/ab12-pic.png?"));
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
    assert!(p
        .upload_url
        .contains("X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F"));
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
    let p = presign_put(&cfg, "media/2026/10/a.png", "image/png").unwrap();
    assert!(p
        .upload_url
        .starts_with("https://minio.example:9000/my-bucket/media/2026/10/a.png?"));
}

#[test]
fn constructor_applies_default_public_base_for_custom_endpoint_and_dotted_bucket() {
    let mut original = test_config();
    let config = S3Config::new(
        original.bucket.clone(),
        original.region.clone(),
        original.access_key.clone(),
        original.secret_key.clone(),
        Some("https://minio.example/storage/".into()),
        String::new(),
    )
    .unwrap();
    assert_eq!(
        config.public_base,
        "https://minio.example/storage/my-bucket"
    );
    original.bucket = "my.bucket".into();
    let config = S3Config::new(
        original.bucket,
        original.region,
        original.access_key,
        original.secret_key,
        None,
        String::new(),
    )
    .unwrap();
    assert_eq!(
        config.public_base,
        "https://s3.us-east-1.amazonaws.com/my.bucket"
    );
}

#[test]
fn path_style_signature_includes_endpoint_prefix_and_bucket() {
    let mut cfg = test_config();
    cfg.endpoint = Some("https://MINIO.EXAMPLE:9000/storage/".into());
    let now = chrono::DateTime::parse_from_rfc3339("2013-05-24T00:00:00Z")
        .unwrap()
        .to_utc();
    let p = presign_put_at(&cfg, "a b.png", "image/png", 900, now).unwrap();
    assert!(p
        .upload_url
        .starts_with("https://minio.example:9000/storage/my-bucket/a%20b.png?"));
    // 固定时间和凭证的完整 SigV4 向量，可捕获只修 URL 而漏修 canonical URI。
    assert_eq!(
        p.upload_url.split("X-Amz-Signature=").nth(1).unwrap(),
        "4c6f5950025672922c579985e8fa1a89ca33ff55650a76386235be982a531987"
    );
}

#[test]
fn invalid_configuration_and_headers_are_rejected() {
    let mut cfg = test_config();
    for ep in [
        "minio.example",
        "file:///tmp/store",
        "https://user:pass@minio.example",
        "https://minio.example?x=1",
        "https://minio.example#fragment",
    ] {
        cfg.endpoint = Some(ep.into());
        assert!(matches!(
            presign_put(&cfg, "a.png", "image/png"),
            Err(Error::S3NotConfigured(_))
        ));
    }
    cfg.endpoint = None;
    assert!(matches!(
        presign_put(&cfg, "a.png", "image/png\r\nx-injected: value"),
        Err(Error::InvalidInput(_))
    ));
    assert!(matches!(
        presign_put(&cfg, "../a.png", "image/png"),
        Err(Error::InvalidInput(_))
    ));
    assert!(sanitize_filename(&format!("a.{}", "x".repeat(2000))).len() <= 77);
}

#[tokio::test]
async fn missing_env_is_clear_error() {
    let _env = crate::test_support::EnvGuard::cleared_s3().await;
    match S3Config::from_env() {
        Err(Error::S3NotConfigured(msg)) => assert!(msg.contains("S3_BUCKET"), "{msg}"),
        other => panic!("expected S3NotConfigured, got {other:?}"),
    }
}
