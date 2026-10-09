//! 会话 Cookie、浏览器来源检查、鉴权与登录限流。

use crate::{
    response::{err, map_core_err},
    state::AppState,
};
use axum::{
    extract::{ConnectInfo, Request, State},
    http::{header, HeaderMap, Method, StatusCode, Uri},
    middleware::Next,
    response::{IntoResponse, Response},
    Json,
};
use monoblog_core::auth;
use serde::Deserialize;
use serde_json::json;
use std::{
    collections::HashSet,
    net::{IpAddr, SocketAddr},
    time::{Duration, Instant},
};

const SESSION_COOKIE: &str = "session";
/// 会话有效期：30 天。
const SESSION_TTL_SECS: i64 = 30 * 24 * 3600;
/// 登录限速：同一 IP 5 分钟内最多 10 次尝试。
const LOGIN_WINDOW: Duration = Duration::from_secs(300);
const LOGIN_MAX_ATTEMPTS: usize = 10;
const LOGIN_MAX_IPS: usize = 4096;
pub(crate) const LOGIN_MAX_CONCURRENT: usize = 4;

/// 只接受受信代理追加的 XFF 链，从右向左剥离受信代理，避免客户端伪造 IP 绕过限流。
pub(crate) fn client_ip(
    peer: IpAddr,
    headers: &HeaderMap,
    trusted_proxies: &HashSet<IpAddr>,
) -> IpAddr {
    if !trusted_proxies.contains(&peer) {
        return peer;
    }
    let mut forwarded = Vec::new();
    for value in headers.get_all("x-forwarded-for") {
        let Ok(value) = value.to_str() else {
            return peer;
        };
        for part in value.split(',') {
            let Ok(ip) = part.trim().parse::<IpAddr>() else {
                return peer;
            };
            forwarded.push(ip);
        }
    }
    forwarded
        .into_iter()
        .rev()
        .find(|ip| !trusted_proxies.contains(ip))
        .unwrap_or(peer)
}

// ---------- 会话 Cookie ----------

fn session_token_from_headers(headers: &HeaderMap) -> Option<String> {
    let cookie = headers.get(header::COOKIE)?.to_str().ok()?;
    cookie.split(';').find_map(|part| {
        let (k, v) = part.trim().split_once('=')?;
        (k.trim() == SESSION_COOKIE).then(|| v.trim().to_string())
    })
}

fn set_session_cookie(token: &str, max_age_secs: i64, secure: bool) -> String {
    let secure = if secure { "; Secure" } else { "" };
    format!(
        "{SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age_secs}{secure}"
    )
}

fn clear_session_cookie(secure: bool) -> String {
    set_session_cookie("", 0, secure)
}

/// 浏览器的写操作必须来自相同主机；未带 Origin 的命令行客户端仍可使用。
pub(crate) async fn require_same_origin(req: Request, next: Next) -> Response {
    if !matches!(*req.method(), Method::GET | Method::HEAD | Method::OPTIONS) {
        let headers = req.headers();
        let cross_site = headers
            .get("sec-fetch-site")
            .is_some_and(|v| v == "cross-site");
        let origin_ok = match headers.get(header::ORIGIN) {
            None => true,
            Some(origin) => {
                let origin = origin.to_str().ok().and_then(|s| s.parse::<Uri>().ok());
                let host = headers
                    .get(header::HOST)
                    .and_then(|h| h.to_str().ok())
                    .or_else(|| req.uri().authority().map(|a| a.as_str()));
                match (origin, host) {
                    (Some(origin), Some(host))
                        if matches!(origin.scheme_str(), Some("http" | "https")) =>
                    {
                        origin
                            .authority()
                            .is_some_and(|a| a.as_str().eq_ignore_ascii_case(host))
                            && matches!(origin.path(), "" | "/")
                            && origin.query().is_none()
                    }
                    _ => false,
                }
            }
        };
        if cross_site || !origin_ok {
            return err(
                StatusCode::FORBIDDEN,
                "cross-origin admin request forbidden",
            )
            .into_response();
        }
    }
    let mut response = next.run(req).await;
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    response
}

pub(crate) async fn require_auth(
    State(state): State<AppState>,
    req: Request,
    next: Next,
) -> Response {
    let ok = match session_token_from_headers(req.headers()) {
        Some(t) => match auth::validate_session(&state.db, &t).await {
            Ok(ok) => ok,
            Err(e) => return map_core_err(e).into_response(),
        },
        None => false,
    };
    if !ok {
        return err(StatusCode::UNAUTHORIZED, "unauthorized").into_response();
    }
    next.run(req).await
}

// ---------- 登录 / 登出 ----------

#[derive(Deserialize)]
pub(crate) struct LoginInput {
    password: String,
}

pub(crate) async fn login(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<LoginInput>,
) -> impl IntoResponse {
    if body.password.len() > 1024 {
        return err(StatusCode::BAD_REQUEST, "password too long").into_response();
    }
    // 限速：先记一次，再判断是否超限。
    let ip = client_ip(addr.ip(), &headers, &state.trusted_proxies);
    {
        let mut map = state.logins.lock().await;
        let now = Instant::now();
        map.retain(|_, times| {
            times.retain(|t| now.duration_since(*t) < LOGIN_WINDOW);
            !times.is_empty()
        });
        if map.len() >= LOGIN_MAX_IPS && !map.contains_key(&ip) {
            return err(
                StatusCode::TOO_MANY_REQUESTS,
                "too many login attempts, try again later",
            )
            .into_response();
        }
        let entry = map.entry(ip).or_default();
        if entry.len() >= LOGIN_MAX_ATTEMPTS {
            return err(
                StatusCode::TOO_MANY_REQUESTS,
                "too many login attempts, try again later",
            )
            .into_response();
        }
        entry.push(now);
    }

    let Ok(_password_work) = state.login_work.try_acquire() else {
        return err(
            StatusCode::TOO_MANY_REQUESTS,
            "login service busy, try again later",
        )
        .into_response();
    };

    let ok = match auth::verify_admin_password(&state.db, &body.password).await {
        Ok(v) => v,
        Err(e) => return map_core_err(e).into_response(),
    };
    if !ok {
        return err(StatusCode::UNAUTHORIZED, "invalid password").into_response();
    }

    match auth::create_session(&state.db, SESSION_TTL_SECS).await {
        Ok((token, expires_at)) => (
            [(
                header::SET_COOKIE,
                set_session_cookie(&token, SESSION_TTL_SECS, state.cookie_secure),
            )],
            Json(json!({ "ok": true, "expires_at": expires_at })),
        )
            .into_response(),
        Err(e) => map_core_err(e).into_response(),
    }
}

pub(crate) async fn logout(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    if let Some(token) = session_token_from_headers(&headers) {
        if let Err(e) = auth::delete_session(&state.db, &token).await {
            return map_core_err(e).into_response();
        }
    }
    (
        [(
            header::SET_COOKIE,
            clear_session_cookie(state.cookie_secure),
        )],
        Json(json!({ "ok": true })),
    )
        .into_response()
}
