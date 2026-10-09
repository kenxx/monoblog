//! 发布 stdout 指标协议与 UTF-8 日志截断。

/// 解析构建输出里的 PAGES=n / WARNINGS=n。
pub(crate) fn parse_build_stats(output: &str) -> (Option<i64>, Option<i64>) {
    let mut pages = None;
    let mut warnings = None;
    for line in output.lines() {
        let line = line.trim();
        if let Some(v) = line.strip_prefix("PAGES=") {
            pages = v.trim().parse::<i64>().ok();
        } else if let Some(v) = line.strip_prefix("WARNINGS=") {
            warnings = v.trim().parse::<i64>().ok();
        }
    }
    (pages, warnings)
}

#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct IncrementalBuildStats {
    pub(crate) rendered: Option<i64>,
    pub(crate) reused: Option<i64>,
    pub(crate) removed: Option<i64>,
}

/// 增量指标统计 HTML/XML 输出，旧自定义脚本省略时返回 null。
pub(crate) fn parse_incremental_stats(output: &str) -> IncrementalBuildStats {
    let mut stats = IncrementalBuildStats::default();
    for line in output.lines() {
        let line = line.trim();
        let field = if let Some(value) = line.strip_prefix("RENDERED=") {
            (&mut stats.rendered, value)
        } else if let Some(value) = line.strip_prefix("REUSED=") {
            (&mut stats.reused, value)
        } else if let Some(value) = line.strip_prefix("REMOVED=") {
            (&mut stats.removed, value)
        } else {
            continue;
        };
        *field.0 = field
            .1
            .trim()
            .parse::<i64>()
            .ok()
            .filter(|value| *value >= 0);
    }
    stats
}

pub(crate) fn tail_chars(s: &str, n: usize) -> String {
    let chars: Vec<char> = s.chars().collect();
    let start = chars.len().saturating_sub(n);
    chars[start..].iter().collect()
}
