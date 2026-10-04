//! Markdown 渲染（pulldown-cmark）。
//!
//! 第 1 步只开基础扩展：表格、删除线、任务列表、脚注。
//! P1 的表格增强 / Mermaid / 代码高亮等不在这里做。

use pulldown_cmark::{html, Options, Parser};

/// 把 Markdown 原文渲染为 HTML 片段。
pub fn render(md: &str) -> String {
    let mut options = Options::empty();
    options.insert(Options::ENABLE_TABLES);
    options.insert(Options::ENABLE_FOOTNOTES);
    options.insert(Options::ENABLE_STRIKETHROUGH);
    options.insert(Options::ENABLE_TASKLISTS);

    let parser = Parser::new_ext(md, options);
    let mut out = String::new();
    html::push_html(&mut out, parser);
    out
}
