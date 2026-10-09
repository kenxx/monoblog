# 相册媒体测试素材

20 个文件保存在仓库根目录 `data/test-media/`，总大小约 10.6 MiB。`data/` 已被 Git 忽略，二进制文件不进入版本库。这里保留下载地址、固定提交、作者、许可、SHA-256、格式预期和衍生配方；脚本不连接数据库，也不创建相册。

在仓库根目录运行，需 Node.js、curl、ImageMagick（含 HEIC/AVIF/WebP/TIFF 解码器）、FFmpeg（含 libx264/libvpx-vp9）。macOS 会额外用 Swift/ImageIO 验证真实 Live Photo 的 Apple MakerNote。

```sh
node scripts/media-fixtures/download.mjs
node scripts/media-fixtures/generate.mjs
node scripts/media-fixtures/verify.mjs
```

`--dir /absolute/test/directory` 可用于独立临时目录。下载仅补齐缺失原件；已有原件哈希不匹配时失败，先删除该测试文件再重新下载。生成脚本默认保留已有衍生文件；`--regenerate` 只重建清单中的衍生样例。验证脚本检查文件真实解码结果，输出 `verification.json`，并记录当前文件 SHA-256。

原始下载文件的哈希始终严格校验。衍生编码结果可能随 FFmpeg/ImageMagick 版本变化；默认记录差异并验证格式，`verify.mjs --exact` 还要求所有衍生文件与参考哈希完全一致。参考工具为 ImageMagick 7.1.2-29 Q16-HDRI、FFmpeg 9.0.1；短片使用固定单线程和 bitexact muxer 标志以避免 WebM 随机 UID。

| 相对 `data/test-media/` 的路径 | 测试内容 | 来源 |
| --- | --- | --- |
| `landscape-orientation-1.jpg` | JPEG 方向 1，正常方向 | 原件，Dave Perrett |
| `landscape-orientation-2.jpg` | JPEG 方向 2，水平镜像 | 原件，Dave Perrett |
| `landscape-orientation-6.jpg` | JPEG 方向 6，旋转方向 | 原件，Dave Perrett |
| `landscape-orientation-8.jpg` | JPEG 方向 8，另一旋转方向 | 原件，Dave Perrett |
| `fox-original.jpg` | 1204×800 真实照片，JPEG | 原件，Kaede Fujisaki |
| `fox-10bit.avif` | 同幅照片的 AVIF，10 位，YUV420 | 上游编码样例，Kaede Fujisaki |
| `star-transparent.png` | 159×159，含透明像素 | 原件，Ryo Hirafuji |
| `star-animated.gif` | 4 帧透明 GIF | 上游动画样例，Ryo Hirafuji |
| `live-photo/IMG_E1887.heic` | iPhone 17 Pro，4032×2268 湖水/小鸭照片 | 原件，thun888 测试库 |
| `live-photo/IMG_E1887.mov` | 配套 HEVC/hvc1，1920×1080，2.975 秒，音轨和 Apple 元数据轨 | 原件，thun888 测试库 |
| `fox-static.webp` | 静态 WebP，640×425 | 本地衍生，缩小和重编码 |
| `star-animated.webp` | 4 帧透明动画 WebP | 本地衍生，GIF 转码 |
| `star-animated.apng` | PNG 容器，含 `acTL`，4 帧透明 APNG | 本地衍生，GIF 转码；FFprobe 确认 4 帧 |
| `star-multisize.ico` | 含透明像素的 64/32/16 三尺寸 ICO | 本地衍生，PNG 转码 |
| `fox.bmp` | BMP3，320×213 | 本地衍生，缩小和重编码 |
| `fox-16bit.tiff` | 16 位 TIFF，LZW，320×213 | 本地衍生；原照片为 8 位，不代表真实 16 位相机动态范围 |
| `fox-progressive.jpg` | 渐进 JPEG，640×425 | 本地衍生，缩小和重编码 |
| `iphone-original.heif` | 手机 HEIF 容器扩展名兼容性 | 原始 HEIC 的逐字节复制，仅改扩展名；不是另一张独立照片 |
| `clip-h264.mp4` | H.264/yuv420p，480×270，1 秒，无音轨 | Live Photo MOV 的本地衍生短片，去除源元数据 |
| `clip-vp9.webm` | VP9/yuv420p，480×270，1 秒，无音轨 | Live Photo MOV 的本地衍生短片，去除源元数据 |

## Live Photo 配对验证

`live-photo/IMG_E1887.heic` 和 `.mov` 来自公开项目中的同一组原始手机文件。HEIC 的 Apple MakerNote 17（ImageIO 实际读取）与 MOV 的 `com.apple.quicktime.content.identifier` 均为 `9079230C-42A6-48F4-A743-6B456E207646`，MOV 还保留 `mebx` 元数据轨。配对依据是文件内部元数据，已确认，并非只有同名文件。验证器在 macOS 用 ImageIO 再读该字段；其他系统检查固定原件哈希、HEIC 中的同一 UUID 和 MOV 元数据。

这组原件保留公开来源中的相机、时间和定位元数据，便于检验导入行为；验证输出不回显定位字段。只在隔离测试环境使用，脚本不自动上传或发布。`.heif` 副本与这张 HEIC 内容完全相同；两段转码短片已移除源元数据，不应当作原生 Live Photo 配套文件。

## 来源与许可

- JPEG 方向样例：[recurser/exif-orientation-examples](https://github.com/recurser/exif-orientation-examples/tree/219294e144531b0c01247913cb58b6f5531b5081)，Dave Perrett，MIT，原样保留许可文本。
- 狐狸照片及 AVIF：[link-u/avif-sample-images 的 Fox Parade](https://github.com/link-u/avif-sample-images/blob/c666a368b73006246694919b5dbcc078317af6cc/README.md#fox-parade---odd-dimensions-images)，Kaede Fujisaki（[@ledyba](https://github.com/ledyba)），[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)。`fox-*`、`fox.bmp` 衍生图片沿用该许可，修改内容为表中缩小/编码/位深转换。
- 星形图及 GIF：[link-u/avif-sample-images 的 Twinkle Star](https://github.com/link-u/avif-sample-images/blob/c666a368b73006246694919b5dbcc078317af6cc/README.md#twinkle-star---image-sequence-test)，Ryo Hirafuji（[@ledyba-z](https://github.com/ledyba-z)），[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，动画 WebP 为本地 GIF 转码。
- 手机 HEIC/MOV：[thun888/LivePhoto 的公开演示素材](https://github.com/thun888/LivePhoto/blob/9f3ea6504403b95ea12417f71cbe1c0ff26b90a5/index.html)，仓库声明 MIT（Copyright 2026 thun888）；保留仓库许可，选取无人物的湖水/小鸭样例。HEIF 扩展名副本与两段短片的衍生关系已列明。

完整许可文本位于 `licenses/`，下载脚本也会复制到素材目录。没有纳入缺少许可证的手机素材仓库、个人相册或网络随机视频。`manifest.json` 是完整的可复现文件清单和校验依据。

测试上传到公开网站也是素材分发：页面或随附说明须保留作者、来源、许可链接与修改说明。尤其狐狸原图、AVIF 和本地衍生图片均受 CC BY-SA 4.0 约束，不能把它们当作无署名可任意发布的照片；公开衍生素材继续采用 CC BY-SA 4.0。隔离测试可以使用整套样例，脚本不会自动执行公开发布。
