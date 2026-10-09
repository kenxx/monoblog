use super::*;
use crate::tests::support::write_node;

#[tokio::test]
async fn renderer_child_receives_runtime_site_url_without_deployment_credentials() {
    let directory = tempfile::tempdir().unwrap();
    let program = directory.path().join("fake-renderer");
    write_node(
        &program,
        r#"#!/bin/sh
set -eu
test -z "${ADMIN_PASSWORD:-}"
test -z "${S3_ACCESS_KEY:-}"
test -z "${S3_SECRET_KEY:-}"
test -z "${AWS_ACCESS_KEY_ID:-}"
test -z "${AWS_SECRET_ACCESS_KEY:-}"
test -z "${AWS_SESSION_TOKEN:-}"
test -z "${AWS_SECURITY_TOKEN:-}"
printf '%s' "$BUILD_SITE_URL"
"#,
    );
    let mut command = Command::new(program);
    for name in [
        "ADMIN_PASSWORD",
        "S3_ACCESS_KEY",
        "S3_SECRET_KEY",
        "AWS_ACCESS_KEY_ID",
        "AWS_SECRET_ACCESS_KEY",
        "AWS_SESSION_TOKEN",
        "AWS_SECURITY_TOKEN",
    ] {
        command.env(name, "private-value");
    }
    command.env("BUILD_SITE_URL", "https://blog.example.test");
    clear_renderer_credentials(&mut command);
    let output = command.output().await.unwrap();
    assert!(output.status.success());
    assert_eq!(
        String::from_utf8(output.stdout).unwrap(),
        "https://blog.example.test"
    );
}
