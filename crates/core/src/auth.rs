//! 单账号登录：Argon2 口令哈希 + 会话 Cookie。
//!
//! - admin 表只有 id = 1 一行，首次启动时由 ADMIN_PASSWORD 环境变量播种；
//! - 会话 token 为 32 字节随机数，库里只存其 SHA-256（token 明文只出现在 Cookie 里）。

use crate::{utc_now_iso, Error};
use argon2::password_hash::{phc::PasswordHash, PasswordHasher, PasswordVerifier};
use argon2::Argon2;
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;

/// 对口令做 Argon2id 哈希（默认参数）。
pub fn hash_password(password: &str) -> Result<String, Error> {
    Argon2::default()
        .hash_password(password.as_bytes())
        .map(|h| h.to_string())
        .map_err(|e| Error::Auth(format!("hash password: {e}")))
}

/// 校验口令。哈希损坏时返回 Err，口令不对时返回 Ok(false)。
pub fn verify_password(hash: &str, password: &str) -> Result<bool, Error> {
    let parsed = PasswordHash::new(hash).map_err(|e| Error::Auth(format!("bad hash: {e}")))?;
    if parsed.salt.is_none() || parsed.hash.is_none() {
        return Err(Error::Auth("bad hash: missing salt or output".into()));
    }
    match Argon2::default().verify_password(password.as_bytes(), &parsed) {
        Ok(()) => Ok(true),
        Err(argon2::password_hash::Error::PasswordInvalid) => Ok(false),
        Err(e) => Err(Error::Auth(format!("bad hash: {e}"))),
    }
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
    if password.chars().count() < 8 {
        return Err(Error::Auth("password must be at least 8 characters".into()));
    }
    if password.len() > 1024 {
        return Err(Error::Auth("password must be at most 1024 bytes".into()));
    }
    let password = password.to_owned();
    let hash = tokio::task::spawn_blocking(move || hash_password(&password))
        .await
        .map_err(|e| Error::Auth(format!("password hashing failed: {e}")))??;
    let now = utc_now_iso();
    let result = sqlx::query("INSERT INTO admin (id, password_hash, created_at, updated_at) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO NOTHING")
        .bind(&hash)
        .bind(&now)
        .bind(&now)
        .execute(pool)
        .await?;
    Ok(result.rows_affected() == 1)
}

/// 校验管理员口令。
pub async fn verify_admin_password(pool: &SqlitePool, password: &str) -> Result<bool, Error> {
    match admin_password_hash(pool).await? {
        Some(hash) => {
            let password = password.to_owned();
            tokio::task::spawn_blocking(move || verify_password(&hash, &password))
                .await
                .map_err(|e| Error::Auth(format!("password verification failed: {e}")))?
        }
        None => Ok(false),
    }
}

/// 创建会话，返回 (token 明文, 过期时间 ISO8601)。ttl_secs 为秒数。
pub async fn create_session(pool: &SqlitePool, ttl_secs: i64) -> Result<(String, String), Error> {
    let ttl = chrono::Duration::try_seconds(ttl_secs)
        .filter(|_| ttl_secs > 0)
        .ok_or_else(|| Error::InvalidInput("session TTL must be a positive duration".into()))?;
    let expires_at = chrono::Utc::now()
        .checked_add_signed(ttl)
        .ok_or_else(|| Error::InvalidInput("session TTL is too large".into()))?
        .to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let bytes: [u8; 32] = rand::random();
    let token = hex::encode(bytes);
    let token_hash = sha256_hex(&token);

    let now = utc_now_iso();

    sqlx::query("DELETE FROM sessions WHERE expires_at <= ?")
        .bind(&now)
        .execute(pool)
        .await?;

    sqlx::query("INSERT INTO sessions (token_hash, expires_at, created_at) VALUES (?, ?, ?)")
        .bind(&token_hash)
        .bind(&expires_at)
        .bind(&now)
        .execute(pool)
        .await?;
    Ok((token, expires_at))
}

/// 校验会话 token 是否有效（存在且未过期），无需写库。
pub async fn validate_session(pool: &SqlitePool, token: &str) -> Result<bool, Error> {
    if token.len() != 64 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Ok(false);
    }
    let now = utc_now_iso();
    let token_hash = sha256_hex(token);
    let n: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM sessions WHERE token_hash = ? AND expires_at > ?")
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

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn session_lifecycle_and_invalid_ttl() {
        let pool = crate::db::connect("sqlite::memory:").await.unwrap();
        for ttl in [0, -1, i64::MAX] {
            assert!(matches!(
                create_session(&pool, ttl).await,
                Err(Error::InvalidInput(_))
            ));
        }
        let (token, _) = create_session(&pool, 3600).await.unwrap();
        assert_eq!(token.len(), 64);
        assert!(validate_session(&pool, &token).await.unwrap());
        assert!(!validate_session(&pool, "invalid").await.unwrap());
        sqlx::query("UPDATE sessions SET expires_at = '2000-01-01T00:00:00Z'")
            .execute(&pool)
            .await
            .unwrap();
        assert!(!validate_session(&pool, &token).await.unwrap());
        let (next, _) = create_session(&pool, 3600).await.unwrap();
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sessions")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(count, 1);
        delete_session(&pool, &next).await.unwrap();
        assert!(!validate_session(&pool, &next).await.unwrap());
    }

    #[test]
    fn malformed_hash_is_an_error() {
        assert!(verify_password("$argon2id$v=19$m=19456,t=2,p=1$c2FsdA", "password123").is_err());
    }

    #[test]
    fn legacy_argon2_hash_remains_valid_after_upgrade() {
        // Argon2 0.5 的已知 PHC 向量：升级后仍应接受数据库中已有账号。
        let hash =
            "$argon2id$v=19$m=256,t=2,p=1$c29tZXNhbHQ$nf65EOgLrQMR/uIPnA4rEsF5h7TKyQwu9U1bMCHGi/4";
        assert!(verify_password(hash, "password").unwrap());
        assert!(!verify_password(hash, "wrong-password").unwrap());
        assert!(verify_password("$argon2id$v=19$m=256,t=2,p=1$c29tZXNhbHQ", "password").is_err());
    }

    #[tokio::test]
    async fn admin_password_uses_character_length() {
        let pool = crate::db::connect("sqlite::memory:").await.unwrap();
        assert!(ensure_admin(&pool, "四个汉字").await.is_err());
        assert!(ensure_admin(&pool, "password123").await.unwrap());
        assert!(!ensure_admin(&pool, "different-password").await.unwrap());
        assert!(verify_admin_password(&pool, "password123").await.unwrap());
        assert!(!verify_admin_password(&pool, "wrong").await.unwrap());
    }
}
