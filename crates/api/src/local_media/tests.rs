use super::*;
use axum::{body::Body, http::Request};
use tower::ServiceExt;

#[tokio::test]
async fn committed_uploads_are_complete_immutable_and_confined_to_uploads() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().join("data/uploads");
    let key = "media/2026/10/photo.png";
    store(&root, key, b"original bytes").await.unwrap();
    assert_eq!(
        tokio::fs::read(root.join(key)).await.unwrap(),
        b"original bytes"
    );
    assert_eq!(
        store(&root, key, b"replacement").await.unwrap_err().0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        tokio::fs::read(root.join(key)).await.unwrap(),
        b"original bytes"
    );
    for key in [
        "../outside",
        "media/../../outside",
        "media/.hidden",
        "/media/file",
        "media//file",
        "private/file",
        "media/back\\slash",
    ] {
        assert_eq!(
            store(&root, key, b"invalid").await.unwrap_err().0,
            StatusCode::BAD_REQUEST,
            "{key}"
        );
    }
    assert!(!directory.path().join("outside").exists());
    assert_eq!(
        std::fs::read_dir(directory.path().join("data/.pending-uploads"))
            .unwrap()
            .count(),
        0
    );
}

#[cfg(unix)]
#[tokio::test]
async fn upload_parent_symlinks_cannot_create_directories_or_files_outside_data() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().join("data/uploads");
    let outside = directory.path().join("private");
    std::fs::create_dir_all(&root).unwrap();
    std::fs::create_dir(&outside).unwrap();
    std::os::unix::fs::symlink(&outside, root.join("media")).unwrap();
    assert_eq!(
        store(&root, "media/2026/10/file.png", b"invalid")
            .await
            .unwrap_err()
            .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(std::fs::read_dir(outside).unwrap().count(), 0);
}

#[cfg(unix)]
#[tokio::test]
async fn public_file_and_directory_symlinks_cannot_expose_private_data() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().join("data/uploads");
    std::fs::create_dir_all(root.join("media")).unwrap();
    let private = directory.path().join("private");
    std::fs::create_dir(&private).unwrap();
    std::fs::write(private.join("secret.txt"), "private data").unwrap();
    std::os::unix::fs::symlink(&private, root.join("album")).unwrap();
    std::os::unix::fs::symlink(private.join("secret.txt"), root.join("media/secret.txt")).unwrap();
    let app = Router::new().nest_service("/uploads", service(root));
    for uri in [
        "/uploads/album/secret.txt",
        "/uploads/media/secret.txt",
        "/uploads/media/%73ecret.txt",
    ] {
        assert_eq!(
            response(&app, uri).await.status(),
            StatusCode::NOT_FOUND,
            "{uri}"
        );
    }
}

async fn response(app: &Router, uri: &str) -> Response {
    app.clone()
        .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
        .await
        .unwrap()
}

#[tokio::test]
async fn images_are_public_and_active_attachments_cannot_run_as_the_admin_origin() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().join("data/uploads");
    store(&root, "media/photo.png", b"image bytes")
        .await
        .unwrap();
    store(&root, "media/document.html", b"<script>alert(1)</script>")
        .await
        .unwrap();
    tokio::fs::write(directory.path().join("data/private.db"), b"private")
        .await
        .unwrap();
    tokio::fs::write(
        directory
            .path()
            .join("data/.pending-uploads/.upload-secret"),
        b"partial",
    )
    .await
    .unwrap();
    let app = Router::new().nest_service("/uploads", service(root));
    let image = response(&app, "/uploads/media/photo.png").await;
    assert_eq!(image.status(), StatusCode::OK);
    assert_eq!(image.headers()[header::CONTENT_TYPE], "image/png");
    assert_eq!(image.headers()[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
    assert!(!image.headers().contains_key(header::CONTENT_DISPOSITION));
    let bytes = axum::body::to_bytes(image.into_body(), 1024).await.unwrap();
    assert_eq!(&bytes[..], b"image bytes");
    let attachment = response(&app, "/uploads/media/document.html").await;
    assert_eq!(attachment.status(), StatusCode::OK);
    assert_eq!(
        attachment.headers()[header::CONTENT_DISPOSITION],
        "attachment"
    );
    assert!(attachment.headers()[header::CONTENT_SECURITY_POLICY]
        .to_str()
        .unwrap()
        .starts_with("sandbox;"));
    for uri in [
        "/uploads/media/",
        "/uploads/private.db",
        "/uploads/.pending-uploads/.upload-secret",
        "/uploads/%2e%2e/private.db",
    ] {
        assert_eq!(
            response(&app, uri).await.status(),
            StatusCode::NOT_FOUND,
            "{uri}"
        );
    }
}

#[tokio::test]
async fn browser_videos_support_ranges_while_heic_originals_download() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().join("data/uploads");
    for extension in ["mp4", "webm", "mov", "heic", "apng"] {
        store(&root, &format!("media/video.{extension}"), b"0123456789")
            .await
            .unwrap();
    }
    let app = Router::new().nest_service("/uploads", service(root));
    for (extension, mime) in [
        ("mp4", "video/mp4"),
        ("webm", "video/webm"),
        ("mov", "video/quicktime"),
        ("apng", "image/png"),
    ] {
        let result = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!("/uploads/media/video.{extension}"))
                    .header(header::RANGE, "bytes=2-5")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(result.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(result.headers()[header::CONTENT_TYPE], mime);
        assert_eq!(result.headers()[header::CONTENT_RANGE], "bytes 2-5/10");
        assert_eq!(result.headers()[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
        assert!(!result.headers().contains_key(header::CONTENT_DISPOSITION));
        let body = axum::body::to_bytes(result.into_body(), 100).await.unwrap();
        assert_eq!(&body[..], b"2345");
    }
    let original = response(&app, "/uploads/media/video.heic").await;
    assert_eq!(
        original.headers()[header::CONTENT_DISPOSITION],
        "attachment"
    );
}
