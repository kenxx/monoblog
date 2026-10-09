//! 评论：访客提交（限频 + 反垃圾校验）/ 按状态列表 / 审核。
//!
//! 反垃圾基线（计划书第 9 章）：内容 ≤ 2000 字符、链接数 ≤ 3、
//! 同一 IP 每小时最多 10 次提交。邮箱只存不公开。

use crate::models::{AdminComment, Comment, CommentStatus, NewComment, PublicComment};
use crate::{utc_now_iso, Error};
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;

/// 评论内容最大字符数。
pub const MAX_CONTENT_CHARS: usize = 2000;
/// 评论内容最大链接数。
pub const MAX_LINKS: usize = 3;
/// 同一 IP 每小时最多提交次数。
pub const MAX_PER_HOUR_PER_IP: i64 = 10;

/// IP 的 SHA-256（只存哈希，不存明文 IP）。
pub fn ip_hash(ip: &str) -> String {
    hex::encode(Sha256::digest(ip.as_bytes()))
}

/// 粗略统计内容中的链接数（http:// 与 https:// 出现次数，大小写不敏感）。
pub fn count_links(content: &str) -> usize {
    let lower = content.to_lowercase();
    lower.matches("http://").count() + lower.matches("https://").count()
}

async fn post_exists(pool: &SqlitePool, post_id: i64) -> Result<bool, Error> {
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM posts WHERE id = ?")
        .bind(post_id)
        .fetch_one(pool)
        .await?;
    Ok(n > 0)
}

/// 提交评论：校验通过后以 pending 入库。
pub async fn submit_comment(
    pool: &SqlitePool,
    post_id: i64,
    input: &NewComment,
    ip: &str,
) -> Result<Comment, Error> {
    if !post_exists(pool, post_id).await? {
        return Err(Error::InvalidInput(format!("post {post_id} not found")));
    }
    let author_name = input.author_name.trim();
    if author_name.is_empty() {
        return Err(Error::InvalidInput("author_name must not be empty".into()));
    }
    if author_name.chars().count() > 50 {
        return Err(Error::InvalidInput(
            "author_name too long (max 50 characters)".into(),
        ));
    }
    let content = input.content.trim();
    if content.is_empty() {
        return Err(Error::InvalidInput("content must not be empty".into()));
    }
    if content.chars().count() > MAX_CONTENT_CHARS {
        return Err(Error::InvalidInput(format!(
            "content too long (max {MAX_CONTENT_CHARS} characters)"
        )));
    }
    if count_links(content) > MAX_LINKS {
        return Err(Error::InvalidInput(format!(
            "too many links (max {MAX_LINKS})"
        )));
    }
    let author_email = input.author_email.clone().unwrap_or_default();
    let author_email = author_email.trim().to_string();
    if author_email.chars().count() > 200 {
        return Err(Error::InvalidInput("author_email too long".into()));
    }

    // 限频：同一 IP 最近 1 小时内的提交数。
    // 先取得写锁，确保并发请求不能同时通过配额检查。
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let hash = ip_hash(ip);
    let since = (chrono::Utc::now() - chrono::Duration::hours(1))
        .to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let n: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM comments WHERE ip_hash = ? AND created_at > ?")
            .bind(&hash)
            .bind(&since)
            .fetch_one(&mut *tx)
            .await?;
    if n >= MAX_PER_HOUR_PER_IP {
        return Err(Error::RateLimited(
            "too many comments from this IP, try again later".into(),
        ));
    }

    let now = utc_now_iso();
    let result = sqlx::query(
        "INSERT INTO comments (post_id, author_name, author_email, content, status, ip_hash, created_at)
         VALUES (?, ?, ?, ?, 'pending', ?, ?)",
    )
    .bind(post_id)
    .bind(author_name)
    .bind(&author_email)
    .bind(content)
    .bind(&hash)
    .bind(&now)
    .execute(&mut *tx)
    .await?;

    let id = result.last_insert_rowid();
    tx.commit().await?;

    get_comment(pool, id)
        .await?
        .ok_or(Error::InvalidInput("comment vanished after insert".into()))
}

/// 按 id 取评论。
pub async fn get_comment(pool: &SqlitePool, id: i64) -> Result<Option<Comment>, Error> {
    let c = sqlx::query_as::<_, Comment>("SELECT * FROM comments WHERE id = ?")
        .bind(id)
        .fetch_optional(pool)
        .await?;
    Ok(c)
}

/// 后台审核队列：按状态过滤（None = 全部），附带文章标题，按 id 倒序。
pub async fn list_comments(
    pool: &SqlitePool,
    status: Option<&str>,
) -> Result<Vec<AdminComment>, Error> {
    if let Some(s) = status {
        if CommentStatus::parse(s).is_none() {
            return Err(Error::InvalidInput(
                "status must be pending|approved|rejected|spam".into(),
            ));
        }
    }
    let rows = sqlx::query_as::<_, AdminComment>(
        "SELECT c.id, c.post_id, p.title AS post_title, c.author_name, c.author_email,
                c.content, c.status, c.created_at
         FROM comments c JOIN posts p ON p.id = c.post_id
         WHERE (?1 IS NULL OR c.status = ?1)
         ORDER BY c.id DESC",
    )
    .bind(status)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

/// 审核：设置评论状态。
pub async fn set_comment_status(
    pool: &SqlitePool,
    id: i64,
    status: CommentStatus,
) -> Result<Option<Comment>, Error> {
    if get_comment(pool, id).await?.is_none() {
        return Ok(None);
    }
    sqlx::query("UPDATE comments SET status = ? WHERE id = ?")
        .bind(status.as_str())
        .bind(id)
        .execute(pool)
        .await?;
    get_comment(pool, id).await
}

/// 批量审核：返回实际更新的条数。
pub async fn batch_set_status(
    pool: &SqlitePool,
    ids: &[i64],
    status: CommentStatus,
) -> Result<u64, Error> {
    if ids.is_empty() {
        return Ok(0);
    }
    let mut seen = std::collections::HashSet::new();
    let ids: Vec<i64> = ids.iter().copied().filter(|id| seen.insert(*id)).collect();
    // 小批量查询避免超出 SQLite 的参数上限；去重确保跨批次也只计数一次。
    let mut tx = pool.begin().await?;
    let mut updated = 0;
    for batch in ids.chunks(500) {
        let placeholders = batch.iter().map(|_| "?").collect::<Vec<_>>().join(",");
        let sql = format!("UPDATE comments SET status = ? WHERE id IN ({placeholders})");
        // 动态部分只有 ? 占位符，全部外部值通过 bind 传入。
        let mut q = sqlx::query(sqlx::AssertSqlSafe(sql.as_str())).bind(status.as_str());
        for id in batch {
            q = q.bind(id);
        }
        updated += q.execute(&mut *tx).await?.rows_affected();
    }
    tx.commit().await?;
    Ok(updated)
}

/// 公开评论列表：仅已通过审核的，按时间正序（只含可公开字段）。
pub async fn list_approved_comments(
    pool: &SqlitePool,
    post_id: i64,
) -> Result<Vec<PublicComment>, Error> {
    let rows = sqlx::query_as::<_, PublicComment>(
        "SELECT author_name, content, created_at FROM comments
         WHERE post_id = ? AND status = 'approved' ORDER BY id ASC",
    )
    .bind(post_id)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::models::NewPost;

    async fn test_pool() -> (SqlitePool, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let url = format!("sqlite:{}/test.db", dir.path().display());
        let pool = db::connect(&url).await.unwrap();
        (pool, dir)
    }

    async fn make_post(pool: &SqlitePool) -> i64 {
        let p = crate::posts::create_post(
            pool,
            &NewPost {
                title: "t".into(),
                slug: None,
                content_md: None,
                summary: None,
                cover_url: None,
                category_id: None,
                status: None,
                tags: None,
                comments_enabled: None,
                is_page: None,
                nav_order: None,
            },
        )
        .await
        .unwrap();
        p.id
    }

    fn new_comment(name: &str, content: &str) -> NewComment {
        NewComment {
            author_name: name.into(),
            author_email: Some("a@b.c".into()),
            content: content.into(),
        }
    }

    #[tokio::test]
    async fn concurrent_submissions_share_the_same_quota() {
        let (pool, _dir) = test_pool().await;
        let pid = make_post(&pool).await;
        let mut tasks = Vec::new();
        for _ in 0..20 {
            let pool = pool.clone();
            tasks.push(tokio::spawn(async move {
                submit_comment(&pool, pid, &new_comment("n", "content"), "9.9.9.9").await
            }));
        }
        let mut accepted = 0;
        for task in tasks {
            match task.await.unwrap() {
                Ok(_) => accepted += 1,
                Err(Error::RateLimited(_)) => {}
                Err(err) => panic!("unexpected error: {err}"),
            }
        }
        assert_eq!(accepted, MAX_PER_HOUR_PER_IP);
    }

    #[tokio::test]
    async fn large_moderation_batches_do_not_exceed_sqlite_parameter_limits() {
        let (pool, _dir) = test_pool().await;
        let pid = make_post(&pool).await;
        let comment = submit_comment(&pool, pid, &new_comment("n", "content"), "1.2.3.4")
            .await
            .unwrap();
        let mut ids: Vec<i64> = (1..=40000).collect();
        ids.push(comment.id);
        assert_eq!(
            batch_set_status(&pool, &ids, CommentStatus::Approved)
                .await
                .unwrap(),
            1
        );
        assert_eq!(
            get_comment(&pool, comment.id)
                .await
                .unwrap()
                .unwrap()
                .status,
            "approved"
        );
    }

    #[tokio::test]
    async fn submit_and_moderate_flow() {
        let (pool, _dir) = test_pool().await;
        let pid = make_post(&pool).await;

        let c = submit_comment(&pool, pid, &new_comment("小明", "写得真好"), "1.2.3.4")
            .await
            .unwrap();
        assert_eq!(c.status, "pending");
        assert_eq!(c.author_email, "a@b.c");
        // ip 只存哈希
        assert_eq!(c.ip_hash, ip_hash("1.2.3.4"));
        assert_ne!(c.ip_hash, "1.2.3.4");

        // 待审不出现在公开列表
        assert!(list_approved_comments(&pool, pid).await.unwrap().is_empty());

        // 审核队列能看到文章标题
        let queue = list_comments(&pool, Some("pending")).await.unwrap();
        assert_eq!(queue.len(), 1);
        assert_eq!(queue[0].post_title, "t");

        // 通过 → 公开可见
        set_comment_status(&pool, c.id, CommentStatus::Approved)
            .await
            .unwrap()
            .unwrap();
        let pub_list = list_approved_comments(&pool, pid).await.unwrap();
        assert_eq!(pub_list.len(), 1);
        assert_eq!(pub_list[0].author_name, "小明");

        // 批量拒绝
        let c2 = submit_comment(&pool, pid, &new_comment("x", "y"), "5.6.7.8")
            .await
            .unwrap();
        let n = batch_set_status(&pool, &[c.id, c2.id], CommentStatus::Rejected)
            .await
            .unwrap();
        assert_eq!(n, 2);
        assert!(list_approved_comments(&pool, pid).await.unwrap().is_empty());

        // 不存在的评论返回 None
        assert!(set_comment_status(&pool, 99999, CommentStatus::Spam)
            .await
            .unwrap()
            .is_none());
    }

    #[tokio::test]
    async fn submit_validation_rejects() {
        let (pool, _dir) = test_pool().await;
        let pid = make_post(&pool).await;

        // 超长
        let long = "x".repeat(MAX_CONTENT_CHARS + 1);
        assert!(matches!(
            submit_comment(&pool, pid, &new_comment("n", &long), "1.1.1.1").await,
            Err(Error::InvalidInput(_))
        ));
        // 超链
        let spammy = "a https://x.y b http://z.w c https://q.r d http://e.f";
        assert!(matches!(
            submit_comment(&pool, pid, &new_comment("n", spammy), "1.1.1.1").await,
            Err(Error::InvalidInput(_))
        ));
        // 空昵称 / 空内容
        assert!(matches!(
            submit_comment(&pool, pid, &new_comment("  ", "ok"), "1.1.1.1").await,
            Err(Error::InvalidInput(_))
        ));
        // 不存在的文章
        assert!(matches!(
            submit_comment(&pool, 99999, &new_comment("n", "ok"), "1.1.1.1").await,
            Err(Error::InvalidInput(_))
        ));
        // 非法状态过滤
        assert!(matches!(
            list_comments(&pool, Some("nope")).await,
            Err(Error::InvalidInput(_))
        ));
    }

    #[tokio::test]
    async fn rate_limit_per_ip() {
        let (pool, _dir) = test_pool().await;
        let pid = make_post(&pool).await;
        for i in 0..MAX_PER_HOUR_PER_IP {
            submit_comment(&pool, pid, &new_comment("n", &format!("c{i}")), "9.9.9.9")
                .await
                .unwrap();
        }
        // 第 11 次被拒
        assert!(matches!(
            submit_comment(&pool, pid, &new_comment("n", "one more"), "9.9.9.9").await,
            Err(Error::RateLimited(_))
        ));
        // 换 IP 不受影响
        submit_comment(&pool, pid, &new_comment("n", "other ip"), "8.8.8.8")
            .await
            .unwrap();
    }

    #[test]
    fn count_links_cases() {
        assert_eq!(count_links("hello"), 0);
        assert_eq!(count_links("see https://a.b and http://c.d"), 2);
        assert_eq!(count_links("HTTPS://A.B"), 1);
    }
}
