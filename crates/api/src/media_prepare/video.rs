//! 短视频转为浏览器可播放的 H.264/AAC MP4，禁止远端或播放列表协议。

use super::{image, process, Metadata, PrepareError, Tools};
use serde::Deserialize;
use std::{path::Path, time::Duration};
use tokio::process::Command;

const CONTAINERS: &str = "mov,matroska,webm,avi,mpeg,mpegts,ogg,flv,asf";
const PROBE_TIMEOUT: Duration = Duration::from_secs(15);
const VIDEO_TIMEOUT: Duration = Duration::from_secs(120);
// FFmpeg 7 lacks scale's reset_sar option. Fit the display aspect ratio inside
// the original dimensions and the output cap, round both sides down to even
// dimensions for 4:2:0, then emit square pixels.
const SQUARE_PIXEL_SCALE: &str = concat!(
    "scale=w='max(2,2*trunc(min(min(1600,iw),min(1600,ih)*dar)/2))':",
    "h='max(2,2*trunc(min(min(1600,ih),min(1600,iw)/dar)/2))':",
    "in_range=auto:out_range=tv,setsar=1",
);

#[derive(Deserialize)]
struct Probe {
    streams: Vec<Stream>,
    format: Format,
}

#[derive(Deserialize)]
struct Stream {
    index: u32,
    codec_type: String,
    width: Option<u32>,
    height: Option<u32>,
    duration: Option<String>,
    #[serde(default)]
    disposition: Disposition,
}

#[derive(Default, Deserialize)]
struct Disposition {
    #[serde(default)]
    attached_pic: u8,
}

#[derive(Deserialize)]
struct Format {
    format_name: String,
    duration: Option<String>,
}

fn inspect(bytes: &[u8]) -> Result<(u32, Metadata), PrepareError> {
    let probe: Probe = serde_json::from_slice(bytes)
        .map_err(|_| PrepareError::invalid("video format could not be identified"))?;
    let stream = probe
        .streams
        .iter()
        .find(|stream| stream.codec_type == "video" && stream.disposition.attached_pic == 0)
        .ok_or_else(|| PrepareError::invalid("media does not contain a playable video stream"))?;
    let area = stream
        .width
        .zip(stream.height)
        .filter(|(width, height)| *width >= 2 && *height >= 2)
        .map(|(width, height)| u64::from(width) * u64::from(height));
    if area.is_none_or(|area| area > 80_000_000) {
        return Err(PrepareError::invalid(
            "video has invalid dimensions or exceeds 80 megapixels",
        ));
    }
    let mut durations = [probe.format.duration.as_deref(), stream.duration.as_deref()]
        .into_iter()
        .flatten()
        .filter_map(|value| value.parse::<f64>().ok());
    let first = durations
        .next()
        .ok_or_else(|| PrepareError::invalid("video duration could not be identified"))?;
    let duration = durations.fold(first, f64::max);
    if !duration.is_finite() || duration <= 0.0 || duration > 120.0 {
        return Err(PrepareError::invalid(
            "video must be no longer than 120 seconds and have a valid duration",
        ));
    }
    Ok((
        stream.index,
        Metadata {
            duration_ms: Some((duration * 1000.0).round() as u64),
            format: Some(probe.format.format_name),
        },
    ))
}

fn input_command(program: &Path, input: &Path) -> Command {
    let mut command = Command::new(program);
    command
        .args([
            "-v",
            "error",
            "-protocol_whitelist",
            "file",
            "-format_whitelist",
            CONTAINERS,
            "-threads",
            "2",
        ])
        .arg("-i")
        .arg(input);
    command
}

pub(super) async fn convert(
    input: &Path,
    dir: &Path,
    tools: &Tools,
) -> Result<Metadata, PrepareError> {
    let mut probe = input_command(&tools.ffprobe, input);
    probe.args(["-show_entries", "format=format_name,duration:stream=index,codec_type,width,height,duration:stream_disposition=attached_pic", "-of", "json"]);
    let (index, metadata) = inspect(&process::run(probe, "FFprobe", PROBE_TIMEOUT).await?)?;
    let mut encode = input_command(&tools.ffmpeg, input);
    encode
        .args(["-nostdin", "-y", "-map"])
        .arg(format!("0:{index}"))
        .args([
            "-map",
            "0:a:0?",
            "-sn",
            "-dn",
            "-vf",
            SQUARE_PIXEL_SCALE,
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "23",
            "-pix_fmt",
            "yuv420p",
            "-color_range",
            "tv",
            "-threads",
            "2",
            "-filter_threads",
            "2",
            "-maxrate",
            "2500k",
            "-bufsize",
            "5000k",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-map_metadata",
            "-1",
            "-movflags",
            "+faststart",
            "-f",
            "mp4",
        ])
        .arg(dir.join("video.mp4"));
    process::run(encode, "FFmpeg", VIDEO_TIMEOUT).await?;
    let mut poster = input_command(&tools.ffmpeg, &dir.join("video.mp4"));
    poster
        .args([
            "-nostdin",
            "-y",
            "-frames:v",
            "1",
            "-map",
            "0:v:0",
            "-f",
            "image2",
        ])
        .arg(dir.join("poster.png"));
    process::run(poster, "FFmpeg", PROBE_TIMEOUT).await?;
    image::convert(&dir.join("poster.png"), dir, tools).await?;
    Ok(metadata)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn probe(duration: &str, stream: serde_json::Value) -> Vec<u8> {
        serde_json::to_vec(&json!({ "format": { "format_name":"mov,mp4", "duration":duration }, "streams":[stream] })).unwrap()
    }

    #[test]
    fn video_probe_requires_short_real_video_with_sensible_geometry() {
        let video =
            json!({"index":2,"codec_type":"video","width":1920,"height":1080,"duration":"2.975"});
        let (index, metadata) = inspect(&probe("2.975", video.clone())).unwrap();
        assert_eq!(index, 2);
        assert_eq!(metadata.duration_ms, Some(2975));
        for duration in ["121", "0", "NaN", "inf", "N/A"] {
            let mut stream = video.clone();
            stream["duration"] = duration.into();
            assert!(inspect(&probe(duration, stream)).is_err(), "{duration}");
        }
        let mut attached = video.clone();
        attached["disposition"] = json!({"attached_pic":1});
        assert!(inspect(&probe("1", attached)).is_err());
        let mut oversized = video.clone();
        oversized["width"] = 80001.into();
        oversized["height"] = 1000.into();
        assert!(inspect(&probe("1", oversized)).is_err());
        assert!(inspect(&probe("1", json!({"index":0,"codec_type":"audio"}))).is_err());
    }
}
