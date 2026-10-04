//! 单账号登录：Argon2 口令哈希 + 会话 Cookie。
//!
//! - admin 表只有 id = 1 一行，首次启动时由 ADMIN_PASSWORD 环境变量播种；
//! - 会话 token 为 32 字节随机数，库里只存其 SHA-256（token 明文只出现在 Cookie 里）。

use crate::{utc_now_iso, Error};
use argon2::password_hash::{rand_core::OsRng, SaltString};
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier};
use rand::RngCore;
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;

/// 对口令做 Argon2id 哈希（默认参数）。
pub fn hash_password(password: &str) -> Result<String, Error> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| Error::Auth(format!("hash password: {e}")))
}

/// 校验口令。哈希损坏时返回 Err，口令不对时返回 Ok(false)。
pub fn verify_password(hash: &str, password: &str) -> Result<bool, Error> {
    let parsed = PasswordHash::new(hash).map_err(|e| Error::Auth(format!("bad hash: {e}")))?;
    Ok(Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok())
}

fn sha256_hex(input: &str) -> String {
    hex::encode(Sha256::digest(input.as_bytes()))
}

/// 取出 admin 口令哈希（无账号时返回 None）。
pub async fn admin_password_hash(pool: &SqlitePool) -> Result<Option<String>, Error> {
    let hash: Option<String> = sqlx::query_scalar("SELECT password_hash FROM admin WHERE id = 1")
        .fetch_optional(pool)
        .await?;
    Ok(hash)
}

/// 账号不存在时用给定口令创建（返回 true 表示本次创建了账号）。
pub async fn ensure_admin(pool: &SqlitePool, password: &str) -> Result<bool, Error> {
    if admin_password_hash(pool).await?.is_some() {
        return Ok(false);
    }
    if password.len() < 8 {
        return Err(Error::Auth("password must be at least 8 characters".into()));
    }
    let hash = hash_password(password)?;
    let now = utc_now_iso();
    sqlx::query("INSERT INTO admin (id, password_hash, created_at, updated_at) VALUES (1, ?, ?, ?)")
        .bind(&hash)
        .bind(&now)
        .bind(&now)
        .execute(pool)
        .await?;
    Ok(true)
}

/// 校验管理员口令。
pub async fn verify_admin_password(pool: &SqlitePool, password: &str) -> Result<bool, Error> {
    match admin_password_hash(pool).await? {
        Some(hash) => verify_password(&hash, password),
        None => Ok(false),
    }
}

/// 创建会话，返回 (token 明文, 过期时间 ISO8601)。ttl_secs 为秒数。
pub async fn create_session(
    pool: &SqlitePool,
    ttl_secs: i64,
) -> Result<(String, String), Error> {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    let token = hex::encode(bytes);
    let token_hash = sha256_hex(&token);

    let expires_at = (chrono::Utc::now() + chrono::Duration::seconds(ttl_secs))
        .to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let now = utc_now_iso();

    sqlx::query("INSERT INTO sessions (token_hash, expires_at, created_at) VALUES (?, ?, ?)")
        .bind(&token_hash)
        .bind(&expires_at)
        .bind(&now)
        .execute(pool)
        .await?;
    Ok((token, expires_at))
}

/// 校验会话 token 是否有效（存在且未过期）。顺带清理过期会话。
pub async fn validate_session(pool: &SqlitePool, token: &str) -> Result<bool, Error> {
    let now = utc_now_iso();
    // 顺手清掉过期会话，表永远保持很小。
    sqlx::query("DELETE FROM sessions WHERE expires_at <= ?")
        .bind(&now)
        .execute(pool)
        .await?;

    let token_hash = sha256_hex(token);
    let n: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM sessions WHERE token_hash = ? AND expires_at > ?",
    )
    .bind(&token_hash)
    .bind(&now)
    .fetch_one(pool)
    .await?;
    Ok(n > 0)
}

/// 删除单个会话（登出）。
pub async fn delete_session(pool: &SqlitePool, token: &str) -> Result<(), Error> {
    let token_hash = sha256_hex(token);
    sqlx::query("DELETE FROM sessions WHERE token_hash = ?")
        .bind(&token_hash)
        .execute(pool)
        .await?;
    Ok(())
}

/// 一键失效全部会话（计划书第 6 章安全基线）。
pub async fn delete_all_sessions(pool: &SqlitePool) -> Result<u64, Error> {
    let result = sqlx::query("DELETE FROM sessions").execute(pool).await?;
    Ok(result.rows_affected())
}
