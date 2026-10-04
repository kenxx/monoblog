//! slug 生成与校验（文章 / 分类 / 标签 / 相册共用）。

/// 把标题转成 URL 友好的 slug；中文等无法转写的标题回退为 `{prefix}-{unix时间戳}`。
pub fn slugify(title: &str, prefix: &str) -> String {
    let mut out = String::new();
    let mut last_dash = true; // 开头视为已有分隔符，避免前导 '-'
    for ch in title.to_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            last_dash = false;
        } else if !last_dash {
            out.push('-');
            last_dash = true;
        }
    }
    let slug = out.trim_matches('-').to_string();
    if slug.is_empty() {
        format!("{prefix}-{}", chrono::Utc::now().timestamp())
    } else {
        slug
    }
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
        assert_eq!(slugify("  Rust 笔记 2026 ", "post"), "rust-2026");
        assert_eq!(slugify("a--b", "post"), "a-b");
        let s = slugify("中文标题", "tag");
        assert!(s.starts_with("tag-"), "fallback: {s}");
        assert!(valid_slug("hello-world"));
        assert!(valid_slug("rust-2026"));
        assert!(!valid_slug(""));
        assert!(!valid_slug("-abc"));
        assert!(!valid_slug("abc-"));
        assert!(!valid_slug("a--b"));
        assert!(!valid_slug("ABC"));
        assert!(!valid_slug("a b"));
    }
}
