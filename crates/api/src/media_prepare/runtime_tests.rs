//! 明确需要部署中的 ImageMagick 7 / FFmpeg runtime，普通单元测试不依赖系统 codec。

use super::*;
use tokio::process::Command;

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../data/test-media/live-photo")
        .join(name)
}

#[tokio::test]
#[ignore = "requires ImageMagick 7 and the repository multi-size ICO fixture"]
async fn runtime_multisize_ico_uses_a_trusted_magic_header_without_a_client_filename() {
    let icon =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../data/test-media/star-multisize.ico");
    let original = tokio::fs::read(&icon).await.unwrap();
    assert_eq!(&original[..6], &[0, 0, 1, 0, 3, 0]);
    let prepared = convert("image", Bytes::from(original.clone()), &Tools::from_env())
        .await
        .unwrap();
    assert_eq!(prepared.metadata.format.as_deref(), Some("ico"));
    assert_eq!(identify(&prepared.large).await, "64 64 False");
    assert_eq!(identify(&prepared.thumb).await, "64 64 False");
    assert!(prepared.video.is_none());
    assert_eq!(tokio::fs::read(&icon).await.unwrap(), original);
}

async fn identify(bytes: &[u8]) -> String {
    let file = tempfile::NamedTempFile::new().unwrap();
    tokio::fs::write(file.path(), bytes).await.unwrap();
    let mut command = Command::new("magick");
    command
        .args(["identify", "-format", "%w %h %[opaque]"])
        .arg(file.path());
    String::from_utf8(
        process::run(command, "ImageMagick", Duration::from_secs(10))
            .await
            .unwrap(),
    )
    .unwrap()
}

#[tokio::test]
#[ignore = "requires ImageMagick 7 installed locally"]
async fn runtime_image_preserves_alpha_resizes_and_blocks_script_formats() {
    let directory = tempfile::tempdir().unwrap();
    let input = directory.path().join("transparent.png");
    let mut command = Command::new("magick");
    command
        .args([
            "-size",
            "2200x1100",
            "xc:none",
            "-fill",
            "white",
            "-draw",
            "circle 1100,550 1100,100",
        ])
        .arg(&input);
    process::run(command, "ImageMagick", Duration::from_secs(10))
        .await
        .unwrap();
    let original = tokio::fs::read(&input).await.unwrap();
    let prepared = convert("image", Bytes::from(original.clone()), &Tools::from_env())
        .await
        .unwrap();
    assert_eq!(prepared.metadata.format.as_deref(), Some("png"));
    assert_eq!(identify(&prepared.large).await, "1600 800 False");
    assert_eq!(identify(&prepared.thumb).await, "480 240 False");
    assert!(prepared.video.is_none());
    assert_eq!(tokio::fs::read(&input).await.unwrap(), original);
    for script in [b"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"10\" height=\"10\"><rect width=\"10\" height=\"10\"/></svg>".as_slice(), b"push graphic-context\nviewbox 0 0 10 10\nfill red\nrectangle 0,0 10,10\npop graphic-context"] {
        let error = convert("image", Bytes::copy_from_slice(script), &Tools::from_env()).await.err().unwrap();
        assert_eq!(error.status, StatusCode::UNPROCESSABLE_ENTITY);
    }
}

#[tokio::test]
#[ignore = "requires ImageMagick 7, FFmpeg and the repository LivePhoto fixture"]
async fn runtime_live_photo_heic_and_mov_create_browser_derivatives_without_changing_originals() {
    let image = tokio::fs::read(fixture("IMG_E1887.heic")).await.unwrap();
    let motion = tokio::fs::read(fixture("IMG_E1887.mov")).await.unwrap();
    let tools = Tools::from_env();
    let photo = convert("image", Bytes::from(image.clone()), &tools)
        .await
        .unwrap();
    assert_eq!(photo.metadata.format.as_deref(), Some("heic"));
    assert!(photo.large.starts_with(b"RIFF"));
    let video = convert("video", Bytes::from(motion.clone()), &tools)
        .await
        .unwrap();
    assert_eq!(video.metadata.duration_ms, Some(2975));
    assert!(video.large.starts_with(b"RIFF"));
    assert!(video.thumb.starts_with(b"RIFF"));
    let encoded = tempfile::NamedTempFile::new().unwrap();
    tokio::fs::write(encoded.path(), video.video.unwrap())
        .await
        .unwrap();
    let mut probe = Command::new("ffprobe");
    probe
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=codec_name,width,height,pix_fmt",
            "-of",
            "json",
        ])
        .arg(encoded.path());
    let output = process::run(probe, "FFprobe", Duration::from_secs(10))
        .await
        .unwrap();
    let output: serde_json::Value = serde_json::from_slice(&output).unwrap();
    let stream = &output["streams"][0];
    assert_eq!(stream["codec_name"], "h264");
    assert_eq!(stream["pix_fmt"], "yuv420p");
    for field in ["width", "height"] {
        assert!(stream[field].as_u64().unwrap() <= 1600);
        assert_eq!(stream[field].as_u64().unwrap() % 2, 0);
    }
    assert_eq!(
        tokio::fs::read(fixture("IMG_E1887.heic")).await.unwrap(),
        image
    );
    assert_eq!(
        tokio::fs::read(fixture("IMG_E1887.mov")).await.unwrap(),
        motion
    );
}

#[tokio::test]
#[ignore = "requires FFmpeg with libx264 and ImageMagick 7 installed locally"]
async fn runtime_anamorphic_video_keeps_display_ratio_with_square_pixels() {
    let dir = tempfile::tempdir().unwrap();
    let input = dir.path().join("anamorphic.mp4");
    let mut generate = Command::new("ffmpeg");
    generate
        .args([
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=s=720x480:r=8:d=0.5",
            "-vf",
            "setsar=4/3",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
        ])
        .arg(&input);
    process::run(generate, "FFmpeg", Duration::from_secs(10))
        .await
        .unwrap();

    let bytes = tokio::fs::read(&input).await.unwrap();
    let output = convert("video", Bytes::from(bytes), &Tools::from_env())
        .await
        .unwrap();
    let mp4 = dir.path().join("square.mp4");
    tokio::fs::write(&mp4, output.video.unwrap()).await.unwrap();
    let mut probe = Command::new("ffprobe");
    probe
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height,sample_aspect_ratio",
            "-of",
            "json",
        ])
        .arg(mp4);
    let output = process::run(probe, "FFprobe", Duration::from_secs(10))
        .await
        .unwrap();
    let output: serde_json::Value = serde_json::from_slice(&output).unwrap();
    let stream = &output["streams"][0];
    assert_eq!(stream["width"], 720);
    assert_eq!(stream["height"], 360);
    assert_eq!(stream["sample_aspect_ratio"], "1:1");
}
