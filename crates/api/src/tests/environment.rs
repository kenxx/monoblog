//! 本测试二进制的 S3 环境互斥与恢复；生产代码不依赖测试环境工具。

use std::ffi::OsString;
use tokio::sync::Mutex;

pub(super) static S3_ENV_LOCK: Mutex<()> = Mutex::const_new(());

const S3_KEYS: &[&str] = &[
    "S3_BUCKET",
    "S3_REGION",
    "S3_ENDPOINT",
    "S3_PUBLIC_BASE",
    "S3_ACCESS_KEY",
    "S3_SECRET_KEY",
];

pub(super) struct S3Environment(Vec<(&'static str, Option<OsString>)>);

impl S3Environment {
    /// 调用方必须先持有 S3_ENV_LOCK，并让恢复 guard 先于锁释放。
    pub(super) fn cleared() -> Self {
        let previous = S3_KEYS
            .iter()
            .map(|&key| (key, std::env::var_os(key)))
            .collect();
        for key in S3_KEYS {
            std::env::remove_var(key);
        }
        Self(previous)
    }
}

impl Drop for S3Environment {
    fn drop(&mut self) {
        for (key, value) in &self.0 {
            match value {
                Some(value) => std::env::set_var(key, value),
                None => std::env::remove_var(key),
            }
        }
    }
}
