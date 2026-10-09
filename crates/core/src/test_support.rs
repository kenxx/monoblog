use std::ffi::OsString;
use tokio::sync::{Mutex, MutexGuard};

const S3_VARS: [&str; 6] = [
    "S3_BUCKET",
    "S3_REGION",
    "S3_ACCESS_KEY",
    "S3_SECRET_KEY",
    "S3_ENDPOINT",
    "S3_PUBLIC_BASE",
];
static ENV_LOCK: Mutex<()> = Mutex::const_new(());

/// 所有修改 S3 环境变量的 core 测试共用此锁，并在退出时恢复原环境。
pub(crate) struct EnvGuard {
    _lock: MutexGuard<'static, ()>,
    previous: Vec<(&'static str, Option<OsString>)>,
}

impl EnvGuard {
    pub(crate) async fn cleared_s3() -> Self {
        let lock = ENV_LOCK.lock().await;
        let previous = S3_VARS
            .into_iter()
            .map(|name| (name, std::env::var_os(name)))
            .collect();
        for name in S3_VARS {
            std::env::remove_var(name);
        }
        Self {
            _lock: lock,
            previous,
        }
    }

    pub(crate) fn set(&self, name: &str, value: &str) {
        assert!(S3_VARS.contains(&name));
        std::env::set_var(name, value);
    }
}

impl Drop for EnvGuard {
    fn drop(&mut self) {
        for (name, value) in &self.previous {
            match value {
                Some(value) => std::env::set_var(name, value),
                None => std::env::remove_var(name),
            }
        }
    }
}
