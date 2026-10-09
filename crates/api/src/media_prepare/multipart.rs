//! 二进制 multipart：元数据为普通字段，派生文件独立命名和 MIME。

use super::Prepared;
use axum::{body::Body, http::header, response::Response};

fn boundary(prepared: &Prepared) -> String {
    loop {
        let value = format!("monoblog-{}", hex::encode(rand::random::<[u8; 16]>()));
        let collides = [&prepared.large, &prepared.thumb]
            .into_iter()
            .chain(prepared.video.iter())
            .any(|bytes| {
                bytes
                    .windows(value.len())
                    .any(|window| window == value.as_bytes())
            });
        if !collides {
            return value;
        }
    }
}

fn part(
    output: &mut Vec<u8>,
    boundary: &str,
    name: &str,
    filename: Option<&str>,
    mime: &str,
    bytes: &[u8],
) {
    output.extend_from_slice(
        format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"").as_bytes(),
    );
    if let Some(filename) = filename {
        output.extend_from_slice(format!("; filename=\"{filename}\"").as_bytes());
    }
    output.extend_from_slice(format!("\r\nContent-Type: {mime}\r\n\r\n").as_bytes());
    output.extend_from_slice(bytes);
    output.extend_from_slice(b"\r\n");
}

pub(super) fn response(prepared: Prepared) -> Response {
    let boundary = boundary(&prepared);
    // Metadata 只有字符串/整数，不存在不可序列化值。
    let metadata = serde_json::to_vec(&prepared.metadata)
        .expect("metadata contains only JSON-compatible values");
    let mut output = Vec::with_capacity(
        prepared.large.len()
            + prepared.thumb.len()
            + prepared.video.as_ref().map_or(0, Vec::len)
            + 1024,
    );
    part(
        &mut output,
        &boundary,
        "metadata",
        None,
        "application/json",
        &metadata,
    );
    part(
        &mut output,
        &boundary,
        "large",
        Some("large.webp"),
        "image/webp",
        &prepared.large,
    );
    part(
        &mut output,
        &boundary,
        "thumb",
        Some("thumb.webp"),
        "image/webp",
        &prepared.thumb,
    );
    if let Some(video) = &prepared.video {
        part(
            &mut output,
            &boundary,
            "video",
            Some("video.mp4"),
            "video/mp4",
            video,
        );
    }
    output.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    Response::builder()
        .header(
            header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from(output))
        .expect("multipart headers contain only generated ASCII values")
}
