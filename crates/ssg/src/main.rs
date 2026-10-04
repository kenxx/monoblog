//! monoblog-ssg: 静态站生成器（独立 binary）。
//!
//! 读出全部已发布文章 → pulldown-cmark 渲染 Markdown → 套极简模板 →
//! 输出 `public/index.html` 与 `public/posts/<slug>/index.html`。
//!
//! 用法：
//!   DATABASE_URL=sqlite:monoblog.db monoblog-ssg [--out public]

use monoblog_core::{db, markdown, models::Post};
use std::path::{Path, PathBuf};

const CSS: &str = r#"
:root { color-scheme: light dark; }
body { max-width: 720px; margin: 2rem auto; padding: 0 1rem;
       font: 16px/1.7 -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; }
header.site { border-bottom: 1px solid #ccc; margin-bottom: 2rem; padding-bottom: 1rem; }
header.site a { text-decoration: none; color: inherit; font-weight: 700; font-size: 1.25rem; }
article.post h1 { font-size: 1.8rem; margin-bottom: 0.25rem; }
time { color: #888; font-size: 0.85rem; }
ul.index { list-style: none; padding: 0; }
ul.index li { margin: 1rem 0; }
ul.index a { font-size: 1.15rem; }
.summary { color: #666; }
pre { background: #f4f4f4; padding: 1rem; overflow-x: auto; border-radius: 6px; }
@media (prefers-color-scheme: dark) { pre { background: #222; } .summary { color: #aaa; } }
code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
table { border-collapse: collapse; width: 100%; margin: 1rem 0; }
th, td { border: 1px solid #ccc; padding: 0.4rem 0.8rem; text-align: left; }
img { max-width: 100%; }
"#;

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// 取发布时间的日期部分（YYYY-MM-DD）用于展示；解析失败则原样返回。
fn display_date(published_at: Option<&str>) -> String {
    match published_at {
        Some(s) => s.get(..10).unwrap_or(s).to_string(),
        None => String::new(),
    }
}

fn page_shell(title: &str, body: &str) -> String {
    format!(
        r#"<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<style>{CSS}</style>
</head>
<body>
<header class="site"><a href="/">monoblog</a></header>
<main>
{body}
</main>
</body>
</html>
"#,
        title = esc(title),
        CSS = CSS,
        body = body
    )
}

fn render_post(post: &Post) -> String {
    let content_html = markdown::render(&post.content_md);
    let body = format!(
        r#"<article class="post">
<h1>{title}</h1>
<time datetime="{dt}">{date}</time>
{content}
</article>"#,
        title = esc(&post.title),
        dt = esc(post.published_at.as_deref().unwrap_or("")),
        date = esc(&display_date(post.published_at.as_deref())),
        content = content_html,
    );
    page_shell(&post.title, &body)
}

fn render_index(posts: &[Post]) -> String {
    let mut items = String::new();
    for p in posts {
        items.push_str(&format!(
            r#"<li><a href="/posts/{slug}/">{title}</a><br><time>{date}</time> <span class="summary">{summary}</span></li>"#,
            slug = esc(&p.slug),
            title = esc(&p.title),
            date = esc(&display_date(p.published_at.as_deref())),
            summary = esc(&p.summary),
        ));
    }
    let body = format!("<h1>文章</h1>\n<ul class=\"index\">\n{items}\n</ul>");
    page_shell("monoblog", &body)
}

fn write_file(path: &Path, content: &str) -> anyhow::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, content)?;
    Ok(())
}

fn parse_args() -> PathBuf {
    let mut out = PathBuf::from("public");
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        if a == "--out" {
            if let Some(v) = args.next() {
                out = PathBuf::from(v);
            }
        }
    }
    out
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let database_url =
        std::env::var("DATABASE_URL").unwrap_or_else(|_| "sqlite:monoblog.db".to_string());
    let out_dir = parse_args();

    let pool = db::connect(&database_url).await?;
    let posts = monoblog_core::posts::list_published(&pool).await?;

    let mut count = 0;
    for post in &posts {
        let html = render_post(post);
        let path = out_dir.join("posts").join(&post.slug).join("index.html");
        write_file(&path, &html)?;
        count += 1;
    }
    write_file(&out_dir.join("index.html"), &render_index(&posts))?;
    count += 1; // 首页

    println!(
        "ssg done: {} published posts -> {} pages in {}",
        posts.len(),
        count,
        out_dir.display()
    );
    Ok(())
}
