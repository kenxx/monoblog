//! ImageMagick 只读取允许的栅格格式，不运行上传内容指定的 delegate/脚本。

use super::{process, Metadata, PrepareError, Tools};
use std::{path::Path, time::Duration};
use tokio::io::AsyncReadExt;
use tokio::process::Command;

const MAX_PIXELS: u64 = 80_000_000;
const TIMEOUT: Duration = Duration::from_secs(45);
const POLICY: &str = r#"<policymap>
  <policy domain="resource" name="memory" value="256MiB"/>
  <policy domain="resource" name="map" value="512MiB"/>
  <policy domain="resource" name="disk" value="1GiB"/>
  <policy domain="resource" name="thread" value="2"/>
  <policy domain="resource" name="time" value="45"/>
  <policy domain="delegate" rights="none" pattern="*"/>
  <policy domain="filter" rights="none" pattern="*"/>
  <policy domain="path" rights="none" pattern="@*"/>
  <policy domain="path" rights="none" pattern="|*"/>
  <policy domain="coder" rights="none" pattern="*"/>
  <policy domain="coder" rights="read|write" pattern="{PNG,JPEG,JPG,GIF,WEBP,HEIC,HEIF,AVIF,TIFF,TIF,BMP,ICO,JP2,J2K,JXL,DNG,RAW,CR2,NEF,ORF,RAF,ARW,PPM,PGM,PBM,PNM,QOI}"/>
</policymap>"#;

pub(super) async fn install_policy(dir: &Path) -> Result<(), PrepareError> {
    tokio::fs::write(dir.join("policy.xml"), POLICY)
        .await
        .map_err(PrepareError::io)
}

fn command(tools: &Tools, dir: &Path) -> Command {
    let mut command = Command::new(&tools.magick);
    command
        .env("MAGICK_CONFIGURE_PATH", dir)
        .env("MAGICK_TEMPORARY_PATH", dir);
    command
}

fn dimensions(output: &[u8]) -> Result<String, PrepareError> {
    let info = String::from_utf8_lossy(output);
    let values: Vec<_> = info.split_whitespace().collect();
    if values.len() != 3 {
        return Err(PrepareError::invalid(
            "image format or dimensions could not be identified",
        ));
    }
    let width = values[1].parse::<u64>().ok();
    let height = values[2].parse::<u64>().ok();
    let area = width.zip(height).and_then(|(w, h)| {
        if w > 0 && h > 0 {
            w.checked_mul(h)
        } else {
            None
        }
    });
    if area.is_none_or(|area| area > MAX_PIXELS) {
        return Err(PrepareError::invalid(
            "image exceeds the 80 megapixel limit or has invalid dimensions",
        ));
    }
    Ok(values[0].to_lowercase())
}

async fn first_frame(input: &Path) -> Result<String, PrepareError> {
    let file = tokio::fs::File::open(input)
        .await
        .map_err(PrepareError::io)?;
    let mut header = Vec::with_capacity(6);
    let mut prefix = file.take(6);
    prefix
        .read_to_end(&mut header)
        .await
        .map_err(PrepareError::io)?;
    // ImageMagick 不会从无后缀 input.bin 嗅探 ICO；仅可靠的 ICONDIR 头选择固定 coder。
    let is_icon = header.len() == 6
        && header[..4] == [0, 0, 1, 0]
        && u16::from_le_bytes([header[4], header[5]]) > 0;
    Ok(if is_icon {
        format!("ICO:{}[0]", input.display())
    } else {
        format!("{}[0]", input.display())
    })
}

pub(super) async fn convert(
    input: &Path,
    dir: &Path,
    tools: &Tools,
) -> Result<Metadata, PrepareError> {
    // [0] 固定只取动画/多页文件的首帧；原始文件另行上传并保留。
    let frame = first_frame(input).await?;
    let mut identify = command(tools, dir);
    identify
        .args(["identify", "-ping", "-format", "%m %w %h"])
        .arg(&frame);
    let format = dimensions(&process::run(identify, "ImageMagick", TIMEOUT).await?)?;
    let mut large = command(tools, dir);
    large
        .arg(&frame)
        .args([
            "-auto-orient",
            "-colorspace",
            "sRGB",
            "-strip",
            "-resize",
            "1600x1600>",
            "-quality",
            "82",
        ])
        .arg(dir.join("large.webp"));
    process::run(large, "ImageMagick", TIMEOUT).await?;
    let mut thumb = command(tools, dir);
    thumb
        .arg(dir.join("large.webp"))
        .args(["-resize", "480x480>", "-quality", "78"])
        .arg(dir.join("thumb.webp"));
    process::run(thumb, "ImageMagick", TIMEOUT).await?;
    Ok(Metadata {
        format: Some(format),
        duration_ms: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn icon_coder_selection_only_uses_a_nonempty_binary_icon_header() {
        let file = tempfile::Builder::new().suffix(".ico").tempfile().unwrap();
        for (bytes, icon) in [
            (&[0, 0, 1, 0, 1, 0][..], true),
            (&[0, 0, 1, 0, 0, 0][..], false),
            (&[0, 0, 1, 0][..], false),
            (&b"<svg/>"[..], false),
        ] {
            tokio::fs::write(file.path(), bytes).await.unwrap();
            let frame = first_frame(file.path()).await.unwrap();
            assert_eq!(frame.starts_with("ICO:"), icon);
        }
    }

    #[test]
    fn dimensions_reject_bombs_and_invalid_geometry_before_decode() {
        assert_eq!(dimensions(b"HEIC 4032 3024").unwrap(), "heic");
        assert!(dimensions(b"PNG 10000 8000").is_ok());
        for input in [
            b"PNG 10000 8001".as_slice(),
            b"PNG 0 10",
            b"PNG 18446744073709551615 3",
            b"PNG 2 invalid",
            b"GIF 1 1 GIF 1 1",
        ] {
            assert_eq!(
                dimensions(input).unwrap_err().status,
                axum::http::StatusCode::UNPROCESSABLE_ENTITY
            );
        }
    }
}
