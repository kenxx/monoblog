//! slug 生成与校验（文章 / 分类 / 标签 / 相册共用）。

use pinyin::ToPinyin;

const MAX_SLUG_LEN: usize = 200;

fn separator(out: &mut String) {
    if !out.is_empty() && !out.ends_with('-') && out.len() < MAX_SLUG_LEN {
        out.push('-');
    }
}

/// 汉字按库的默认单字读音转无声调拼音；英文词组和数字保留，标点折为单连字符。
/// 无法转写的标题回退为 `{prefix}-{unix时间戳}`。
pub fn slugify(title: &str, prefix: &str) -> String {
    let mut out = String::with_capacity(title.len().min(MAX_SLUG_LEN));
    for ch in title.chars() {
        if out.len() >= MAX_SLUG_LEN {
            break;
        }
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
        } else if let Some(pinyin) = ch.to_pinyin() {
            // ü 用惯用 ASCII 写法 v；ê 简化为 e，输出始终符合 URL slug 形状。
            let syllable: String = pinyin
                .plain()
                .chars()
                .filter_map(|ch| match ch {
                    'ü' => Some('v'),
                    'ê' => Some('e'),
                    ch if ch.is_ascii_alphanumeric() => Some(ch),
                    _ => None,
                })
                .collect();
            if !syllable.is_empty() {
                let gap = usize::from(!out.is_empty() && !out.ends_with('-'));
                if out.len() + gap + syllable.len() > MAX_SLUG_LEN {
                    break;
                }
                separator(&mut out);
                out.push_str(&syllable);
                separator(&mut out);
            }
        } else {
            separator(&mut out);
        }
    }
    out.truncate(out.trim_end_matches('-').len());
    if out.is_empty() {
        let prefix = if valid_slug(prefix) && prefix.len() <= 160 {
            prefix
        } else {
            "post"
        };
        format!("{prefix}-{}", crate::clock::now().unix_timestamp())
    } else {
        out
    }
}

/// 显式 slug 只在包含可转写汉字时自动转换；ASCII 输入继续沿用严格校验。
pub(crate) fn normalize_explicit_slug(value: &str, prefix: &str) -> Result<String, crate::Error> {
    let value = value.trim();
    let slug = if value.chars().any(|ch| ch.to_pinyin().is_some()) {
        slugify(value, prefix)
    } else {
        value.to_lowercase()
    };
    if !valid_slug(&slug) {
        return Err(crate::Error::InvalidInput("invalid slug".into()));
    }
    Ok(slug)
}

/// 留出冲突后缀的长度，保证自动生成的 slug 同样通过长度校验。
pub(crate) fn with_suffix(base: &str, n: usize) -> String {
    let suffix = format!("-{n}");
    let stem = base[..base.len().min(200 - suffix.len())].trim_end_matches('-');
    format!("{stem}{suffix}")
}

/// slug 形状校验：`[a-z0-9-]`、不以 `-` 开头/结尾、无连续 `--`、长度 ≤ 200。
pub fn valid_slug(slug: &str) -> bool {
    !slug.is_empty()
        && slug.len() <= 200
        && slug
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && !slug.starts_with('-')
        && !slug.ends_with('-')
        && !slug.contains("--")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugify_cases() {
        assert_eq!(slugify("Hello World", "post"), "hello-world");
        assert_eq!(slugify("  Rust 笔记 2026 ", "post"), "rust-bi-ji-2026");
        assert_eq!(slugify("a--b", "post"), "a-b");
        assert_eq!(slugify("中文标题", "tag"), "zhong-wen-biao-ti");
        assert!(valid_slug("hello-world"));
        assert!(valid_slug("rust-2026"));
        assert!(!valid_slug(""));
        assert!(!valid_slug("-abc"));
        assert!(!valid_slug("abc-"));
        assert!(!valid_slug("a--b"));
        assert!(!valid_slug("ABC"));
        assert!(!valid_slug("a b"));
        assert!(valid_slug(&slugify(&"a".repeat(250), "post")));
        assert!(valid_slug(&with_suffix(&"a".repeat(200), 999)));
    }
}

#[cfg(test)]
mod pinyin_tests;
