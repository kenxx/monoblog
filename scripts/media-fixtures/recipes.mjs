/** 衍生测试文件的固定配方；输入均来自经过 SHA-256 校验的原始样例。 */
export const recipes = {
  'webp-static': {
    input: 'fox-original.jpg', tool: 'magick',
    args: ['-strip', '-resize', '640x', '-quality', '80'],
  },
  'webp-animated': {
    input: 'star-animated.gif', tool: 'magick',
    args: ['-coalesce', '-strip', '-loop', '0'],
  },
  apng: {
    input: 'star-animated.gif', tool: 'ffmpeg',
    args: ['-plays', '0', '-pix_fmt', 'rgba', '-fflags', '+bitexact', '-flags:v', '+bitexact', '-f', 'apng'],
  },
  'ico-multisize': {
    input: 'star-transparent.png', tool: 'magick',
    args: ['-strip', '-define', 'icon:auto-resize=64,32,16'],
  },
  bmp: {
    input: 'fox-original.jpg', tool: 'magick',
    args: ['-strip', '-resize', '320x'], outputPrefix: 'BMP3:',
  },
  'tiff-16bit': {
    input: 'fox-original.jpg', tool: 'magick',
    args: ['-strip', '-resize', '320x', '-depth', '16', '-compress', 'LZW'],
  },
  'jpeg-progressive': {
    input: 'fox-original.jpg', tool: 'magick',
    args: ['-strip', '-resize', '640x', '-interlace', 'Plane', '-quality', '85'],
  },
  'heif-extension-alias': {
    input: 'live-photo/IMG_E1887.heic', tool: 'copy', args: [],
  },
  'h264-short': {
    input: 'live-photo/IMG_E1887.mov', tool: 'ffmpeg',
    args: ['-t', '1', '-vf', 'scale=480:-2', '-an', '-map_metadata', '-1',
      '-c:v', 'libx264', '-threads', '1', '-preset', 'fast', '-crf', '28',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-fflags', '+bitexact', '-flags:v', '+bitexact'],
  },
  'webm-short': {
    input: 'live-photo/IMG_E1887.mov', tool: 'ffmpeg',
    args: ['-t', '1', '-vf', 'scale=480:-2', '-an', '-map_metadata', '-1',
      '-c:v', 'libvpx-vp9', '-threads', '1', '-crf', '38', '-b:v', '0', '-pix_fmt', 'yuv420p',
      '-fflags', '+bitexact', '-flags:v', '+bitexact'],
  },
};
