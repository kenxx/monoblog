//! 相册媒体关联字段的创建校验；普通说明/排序 PATCH 不修改媒体类型。

use crate::{media::valid_url, models::NewPhoto, Error};

const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

/// 发布器接受 HTTP(S) 或根相对路径，并用 decodeURIComponent 检查编码后的字符。
/// 保留旧 photo.url 的通用策略，仅约束本次新增的媒体关联地址。
fn valid_media_url(value: &str) -> bool {
    if !valid_url(value) || (!value.starts_with('/') && url::Url::parse(value).is_err()) {
        return false;
    }
    // percent-encoding 保留坏转义；先检查 %HH，达到 decodeURIComponent 的拒绝语义。
    let mut bytes = value.bytes();
    while let Some(byte) = bytes.next() {
        if byte == b'%'
            && (!bytes.next().is_some_and(|value| value.is_ascii_hexdigit())
                || !bytes.next().is_some_and(|value| value.is_ascii_hexdigit()))
        {
            return false;
        }
    }
    percent_encoding::percent_decode_str(value)
        .decode_utf8()
        .is_ok_and(|decoded| {
            !decoded.starts_with("//")
                && !decoded.contains('\\')
                && !decoded.chars().any(char::is_control)
        })
}

pub(super) struct MediaFields<'a> {
    pub media_type: &'a str,
    pub original_url: &'a str,
    pub video_url: &'a str,
    pub motion_original_url: &'a str,
    pub duration_ms: Option<i64>,
}

pub(super) fn validate(input: &NewPhoto) -> Result<MediaFields<'_>, Error> {
    let media_type = input.media_type.as_deref().unwrap_or("image").trim();
    if !matches!(media_type, "image" | "live_photo" | "video") {
        return Err(Error::InvalidInput(
            "media_type must be image|live_photo|video".into(),
        ));
    }
    let original_url = input.original_url.as_deref().unwrap_or_default().trim();
    let video_url = input.video_url.as_deref().unwrap_or_default().trim();
    let motion_original_url = input
        .motion_original_url
        .as_deref()
        .unwrap_or_default()
        .trim();
    for (key, value) in [
        ("original_url", original_url),
        ("video_url", video_url),
        ("motion_original_url", motion_original_url),
    ] {
        if !value.is_empty() && !valid_media_url(value) {
            return Err(Error::InvalidInput(format!(
                "{key} must be HTTP(S) or a safe root-relative URL"
            )));
        }
    }
    if media_type != "image" && video_url.is_empty() {
        return Err(Error::InvalidInput(
            "video_url is required for live_photo and video".into(),
        ));
    }
    if input
        .duration_ms
        .is_some_and(|duration| !(0..=MAX_SAFE_INTEGER).contains(&duration))
    {
        return Err(Error::InvalidInput(format!(
            "duration_ms must be an integer between 0 and {MAX_SAFE_INTEGER}"
        )));
    }
    Ok(MediaFields {
        media_type,
        original_url,
        video_url,
        motion_original_url,
        duration_ms: input.duration_ms,
    })
}
