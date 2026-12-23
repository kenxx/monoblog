# monoblog

部署、备份和恢复见 [部署与恢复手册](OPERATIONS.md)，版本发布见其 [GitHub Actions + Changesets 章节](OPERATIONS.md#版本发布github-actions--changesets)。

个人博客系统（单人自用）：Rust 底座 + React 预渲染静态前台 + SPA 写作后台。
计划书见 `~/workspace/your_files/blog-system-plan/blog-system-plan.pdf`。

## 一句话

- **公开站**：多页静态站（非 SPA），Vite + React + TS + Tailwind。代码部署时预编译
  renderer 和浏览器资源；内容发布时从数据库快照增量生成 HTML（含表格、Mermaid SVG、代码高亮）。
  阅读页与相册共享页头、页脚和配色；看图工作台、直方图与地图也随系统浅色／深色切换。
- **后台**：SPA 写作台（`/admin`，由 Rust 服务托管），默认所见即所得，支持 Markdown 源码、双栏预览、数学公式输入、
  图片粘贴默认存到本地 data，也可在后台启用 S3；点击文章「发布」即保存并上线。
- **Rust**：Axum API（管理/评论/上传签名/内容发布）+ SQLite + 一致内容快照 + 原子发布。
- **评论**：自建，站点级总开关默认**关闭**，可逐篇文章开启，人工审核后展示。
- **相册**：前台照片墙、看图弹窗和独立单张页；支持缩略图条、RGB/亮度直方图和拍摄信息。
- **文章相册**：默认隐藏；开启后自动汇总已发布文章的封面与正文图片，大图页可阅读原文。
- **AI 写作**：AI SDK 接入模型，assistant-ui 提供带当前草稿上下文的聊天；支持标题、slug、分类、标签、摘要和正文建议。

## 目录结构

```
monoblog/
├── Cargo.toml                 # workspace（core / api / export / publish）
├── AGENTS.md                  # 开发规范、模块职责和验证要求
├── scripts/
│   ├── publish.sh             # 已编译 monoblog-publish 的兼容入口
│   ├── check-source-lines.mjs  # 手写源码/测试/配置每文件最多 500 行
│   └── smoke-test.mjs         # 临时数据库/部署目录的集成验证
├── data/                     # 默认本地上传，和数据库位于同一父目录，不进 Git
│   ├── uploads/              # 图片/附件；仅此子目录通过 /uploads/ 公开
│   └── .pending-uploads/     # 私有上传暂存，完成后原子提交
├── crates/
│   ├── core/                  # 数据模型、SQLite 访问、S3 SigV4、内容快照
│   │   ├── migrations/        # 数据库迁移
│   │   └── src/
│   ├── api/                   # monoblog-api：管理/评论 API + 后台 SPA
│   ├── export/                # monoblog-export：独立 JSON 导出工具
│   └── publish/               # monoblog-publish：快照 → Node renderer → release
└── web/
    ├── vite.config.ts         # 浏览器增强资源 → build/client/
    ├── vite.renderer.config.ts# Node renderer → build/server/render.mjs
    ├── vite.admin.config.ts   # 后台 SPA → dist-admin/
    ├── vite.ai.config.ts      # AI SDK Node worker → dist-ai/worker.mjs
    ├── ai/                   # 模型适配、写作建议、聊天与 SearXNG 工具
    ├── build/                 # 代码部署产物；内容发布期间保持不变
    │   ├── client/            # 带哈希资源 + .vite/manifest.json
    │   └── server/            # render.mjs + 分块文件
    ├── dist-admin/            # 后台页面及浏览器资源
    ├── dist-ai/               # 私有 AI worker，仅由后台 API 调用
    ├── releases/              # 每次内容发布独立的 release 目录
    ├── dist                   # Unix 下指向当前 release 的相对符号链接
    ├── .render-cache.json     # 私密增量缓存，不在公开 dist 中
    ├── src/
    │   ├── lib/               # 内容类型/校验、Markdown、Node/浏览器 Mermaid renderer
    │   ├── components/        # Layout 等
    │   ├── pages/             # 公开站 React 页面
    │   ├── comments.ts        # 评论岛
    │   ├── enhancements/      # 表格排序、代码复制/折叠
    │   └── admin/             # SPA 写作后台
    └── scripts/
        ├── site.tsx           # 内容快照 → 静态 HTML/XML
        ├── incremental.ts     # 页面依赖指纹、Markdown 缓存与磁盘文件复用
        └── render.ts          # 预编译 Node renderer 入口
```

## 前置要求

- Rust 1.94.0（`rustup` 按 `rust-toolchain.toml` 安装）+ C 编译器（SQLite 需要）
- Node.js 22.22.2 / 24.15.0 以上，或 26+；仓库 `.nvmrc` 固定 22.23.5
- pnpm 12.17.0（`web/package.json` 固定版本；使用 Corepack 或安装对应版本的 pnpm）
- 原生内容发布目前支持 macOS、Linux 等 Unix 平台；非 Unix 平台会明确拒绝发布

依赖安装使用 `pnpm install --frozen-lockfile`；Rust 使用已提交的 `Cargo.lock` 和
`--locked`。pnpm 仅允许已核实的 esbuild 构建脚本，保留默认发布时间策略。

## 后端（Rust）

开发时在项目根目录运行：

```bash
cd /path/to/monoblog

# 首次启动：设置管理员口令（>= 8 位），自动建库 + 跑迁移 + 播种账号
ADMIN_PASSWORD='你的口令' cargo dev

# 已有管理员账号时不需要再设置口令
cargo dev
```

`cargo dev` 是 `.cargo/config.toml` 中的 `cargo watch` 别名，本机已安装
`cargo-watch`；其他机器首次使用可运行 `cargo install cargo-watch --locked`。
启动后修改 Rust 源码、迁移、Cargo 配置或工具链文件，会自动增量编译发布器和
API，再重启 API；编译失败时显示错误，修好并保存即可重新启动。数据库、
`data` 上传和前端构建产物不在监听范围内，日常发布和上传不会触发重启。
使用 `Ctrl+C` 停止。切换到此命令前，先停止占用 3000 端口的旧 API 进程。

环境变量：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `DATABASE_URL` | `sqlite:monoblog.db` | SQLite 路径 |
| `ADMIN_PASSWORD` | 无 | 仅首次启动播种账号时需要 |
| `PORT` | `3000` | 监听端口 |
| `RUST_LOG` | `info` | Rust 日志级别，可按模块筛选；SQL 查询日志始终关闭以保护私有设置 |
| `LOG_DIR` | 无 | 额外保存按 UTC 日期轮转的 JSON 行日志，最多保留 14 个文件 |
| `COOKIE_SECURE` | `false` | HTTPS 部署设为 `true`，为会话 Cookie 添加 Secure |
| `TRUSTED_PROXY_IPS` | 空 | 逗号分隔的可信代理 IP；仅这些代理的 X-Forwarded-For 用于访客限流 |
| `S3_BUCKET` | 无 | 兼容旧部署；没有后台存储记录时使用，未设则本地上传 |
| `S3_REGION` | `us-east-1` | |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | 无 | 兼容旧部署；日常在后台填写，不进源码 |
| `S3_ENDPOINT` | 无 | 可选，兼容 S3 协议的对象存储 |
| `S3_PUBLIC_BASE` | AWS 桶地址；自定义端点则为 `{endpoint}/{bucket}` | 公开访问基地址覆盖 |
| `PUBLISH_BIN` | API 可执行文件同目录的 `monoblog-publish` | 已编译的原生发布程序路径 |
| `PUBLISH_SCRIPT` | 无 | 显式指定时使用自定义兼容脚本；正常发布不需要 |
| `MONOBLOG_WEB_DIR` | 项目的 `web/` | 编译产物、后台资源、release 和当前 dist 的部署目录 |
| `MONOBLOG_DB` | CLI 回退 `DATABASE_URL` 或项目库；后台强制当前服务的绝对数据库 URL | 内容发布读取的库 |
| `NODE_BIN` | `node` | 运行预编译 renderer 和 AI worker 的 Node 可执行文件 |
| `MONOBLOG_AI_WORKER` | `<MONOBLOG_WEB_DIR>/dist-ai/worker.mjs` | 可覆盖已编译 AI worker 路径 |
| `BUILD_SITE_URL` | `http://localhost:3000` | 发布时读取；feed/sitemap 的站点 origin，不支持子路径部署 |
| `PUBLIC_API_BASE` | 空（同源） | 发布时读取；评论服务 origin，跨源请求不携带管理员 Cookie |
| `MAGICK_BIN` | `magick` | 相册兼容图片预览使用的 ImageMagick 可执行文件 |
| `FFMPEG_BIN` / `FFPROBE_BIN` | `ffmpeg` / `ffprobe` | 相册短视频转码、封面和时长探测 |

登录限速：同一 IP 5 分钟内超过 10 次登录尝试 → 429。
评论提交限频：同一 IP 每小时最多 10 条；内容 ≤ 2000 字、链接数 ≤ 3。

反向代理须保留外部 `Host`，并覆盖或正确追加 `X-Forwarded-For`。管理员写操作
校验 `Origin`，后台与管理 API 需同源。公开评论 API 独立允许 GET/POST 跨源。

同一个 Rust 服务提供公开站 `http://localhost:3000/`、后台
`http://localhost:3000/admin/` 和 `/api/*`。先 `cd web && pnpm build` 编译代码，
再从后台发布文章或在「设置」页更新网站；公开站读取 `web/dist` 中当前 release。
首次尚未发布时，首页会提示进入后台；之后发布无需重启服务。不存在或已撤回的文章
返回 404，公开站不会回退到后台或首页。
开发时 `cd web && pnpm dev:admin`，访问 `/admin/`；深链刷新回退到后台入口，
`/api` 与 `/uploads` 自动代理至 3000 端口。

## 服务日志

Rust 服务默认向终端 stderr 输出启动、API 请求、错误和 AI 使用记录；开发时直接在
`cargo dev` 的终端查看。需要保存日志时，启动前指定私有目录：

```bash
LOG_DIR=./data/logs RUST_LOG=info cargo dev
# 已编译的部署程序使用同样的环境变量
LOG_DIR=./data/logs RUST_LOG=info ./target/release/monoblog-api
```

文件名为 `monoblog-api.YYYY-MM-DD.jsonl`，每行一个 JSON 对象，可用 `tail -f` 查看
当天文件，或用 `rg '"target":"monoblog_ai"' data/logs/monoblog-api.*.jsonl` 筛选 AI
记录。目录初始化失败会明确阻止启动；运行期间文件写入失败会向终端告警。正常停止时
会有限等待、尽力刷新缓冲日志，慢盘或大量积压时不保证完整写入。日志目录应放在私有
位置，示例中的 `data/logs` 不属于公开上传目录。

API 请求记录方法、路由模板、状态、耗时和服务端生成的 `request_id`；AI 开始与结束
记录使用同一个 ID，包含操作、供应商、模型、耗时、结果、工具调用次数和模型返回的
token 用量（输入、输出、总量，以及可用时的缓存和推理用量）。失败记录安全的错误类别
与可用的上游 HTTP 状态，取消和超时分别记录。流式 HTTP 200 只表示响应已开始，最终
结果以 AI 结束记录为准。供应商未返回用量或提前取消时，未知字段省略，不能据此计算
实际账单。日志不写 API Key、Cookie、提示词、文章正文、聊天内容或上游原始异常。
更新后需重新编译 Rust 和 AI worker（`cd web && pnpm build:ai`）。

## 文件存储

无需 S3 配置即可上传图片和附件。API 启动时自动在数据库父目录建立
`data/uploads`：默认从项目根目录运行时就是 `monoblog/data/uploads`，相册原图、
大图和缩略图也保存在这里。单次本地上传上限 50 MiB。公开链接为 `/uploads/<key>`，
上传需要管理员会话，写入先暂存再原子提交，不能覆盖已有文件。`data` 的其他内容
不会被静态服务公开；HTML 等主动内容作为附件下载。

在后台「设置 → S3 对象存储」填写 Bucket、Region、Endpoint、公开访问地址和凭证，
勾选启用后保存。Endpoint 留空使用 AWS，公开访问地址留空自动生成；关闭 S3 即切回
本地存储。切换只影响后续上传，已有本地和 S3 链接继续有效，不会自动搬迁文件。
两份密钥不回显，留空保留已有值，填写新值会替换；明确勾选清除则删除密钥并停用 S3。
配置保存后即时生效，无需重启，也不会触发上传或同步。

S3 图片直传不依赖服务器 AWS CLI；Bucket 的 CORS 需允许站点来源的 PUT 和
Content-Type 请求头。「同时同步网站到 S3」默认关闭，开启后下次发布使用 AWS CLI
同步公开 release 到 `s3://<bucket>/site/`，服务器需先安装 AWS CLI。
后台配置优先于旧环境变量；保存停用配置后也不会退回旧环境凭证。

存储配置与凭证保存在私有 SQLite 数据库中，不进入公开配置响应、内容快照、
renderer 环境或网站产物。备份时保留数据库和整个 `data` 目录，并保护数据库备份。
删除文章/相册记录不会自动删除已上传文件。若公开站由外部静态服务托管，需同源反代
`/uploads` 到 Rust 服务。

### 本地草稿恢复

写作台会将未保存的文章表单保留在同浏览器、同站点的本地存储中；各编辑标签页保留独立副本。
重新打开文章时可选择恢复或丢弃；恢复仅载入编辑器，不会提交到服务器或自动发布。
如果副本基于更早的服务器版本，写作台会标明并要求你核对后手动保存。服务器在同一写事务内检查
版本和保存内容，可防止不同标签页或设备上的旧版本覆盖更新内容。

副本会跨刷新、重启和登出保留，不是加密备份。共享浏览器请不要保留私密草稿；浏览器禁用存储、
配额已满或清理站点数据时，恢复副本可能无法保存或被删除。

## AI 写作配置

先编译前端代码，在后台「设置 → AI 写作」选择供应商、填写模型 ID 和 API Key，勾选
启用后保存。支持 OpenAI、Anthropic、DeepSeek、OpenRouter 和 OpenAI Compatible。
模型 ID 使用供应商提供的完整名称；模型接口地址留空使用供应商默认值，代理或自建服务
填写完整 Base URL。OpenAI Compatible 必须填写接口地址（通常以 `/v1` 结尾），
也可连接无需密钥的本地服务。温度与最大输出 token 可配置，实际能力由所选模型决定。
目前使用一份活动模型配置，所有写作操作和聊天共用。

密钥只写不回显，留空保留，填写新值替换，明确勾选清除后删除。更换供应商或接口地址
时必须提供新密钥或明确清除旧密钥。配置存于私有 SQLite 数据库，不进入通用站点设置、
内容快照、公开页面、renderer 环境或发布日志。保存后下次 AI 请求使用新配置，无需重启。

标题、slug、分类与标签的 AI 小按钮在各自控件的右侧；摘要使用右上角，
正文润色跟随编辑工具栏，与格式按钮一起排列和换行。标签数量可选
1–10 个，默认 5 个；分类和标签优先复用已有名称，新名称随文章保存创建。每项操作
先展示建议，点击应用才修改草稿；请求期间或建议展示后编辑过草稿，需要重新生成，
迟到结果不会覆盖后续修改。AI slug 根据标题和正文生成简短英文链接，原有中文拼音
自动生成功能继续保留；已发布过的链接不允许重新生成。正文润色保留原有元信息、注释和固定链接。AI 操作不自动
保存或发布文章。

左下角「AI 聊天」展开 assistant-ui 客服式悬浮聊天窗，可一边写作一边提问，
没有遮罩、不锁编辑器焦点。悬窗固定在左下角按钮上方，各种屏幕宽度都不占正文布局，
展开和收起不改变文章宽度、滚动位置；消息在窗内滚动，窄屏自动限制窗口宽高。
同一个按钮或面板右上角按钮可收起，
再次展开会保留聊天记录和未发送输入；收起后在途回复继续生成，点击「停止回复」
或离开当前文章才取消。每次发送都附带当前标题、正文、摘要、分类和标签。
支持流式回答，离开文章后清除本篇文章的聊天记录。聊天回答不会自动写入正文。

可选填写 SearXNG 实例地址或 `/search` 地址，为模型提供 `web_search` 工具。
实例需在 `settings.yml` 的 `search.formats` 中启用 `json`；接口使用
`GET /search?q=...&format=json`（[SearXNG 搜索 API](https://docs.searxng.org/dev/search_api.html)）。
模型需支持工具调用，按聊天需求决定是否搜索。搜索最多返回 5 条摘要，单次搜索超时
10 秒，模型最多执行 4 步，每次请求最多搜索 4 次。留空时不注册搜索工具。

AI 请求由已登录的后台调用，后端限制并发、输入、输出和执行时间。API 通过 stdin
传递私有配置给预编译 Node worker，运行期间不安装依赖、不编译代码，也不触发网站发布。
开发时先运行 `cd web && pnpm build:ai`；部署时交付 `web/dist-ai` 和生产依赖，
与现有 Node renderer 共用 `NODE_BIN`。模型服务、密钥和 SearXNG 的连通性需要在实际
部署环境中配置验证；测试使用隔离数据库和本地模拟服务。

## 代码编译与部署

```bash
cd /path/to/monoblog
cargo build --workspace --release --locked
cd web
pnpm install --frozen-lockfile
pnpm build
```

`pnpm build` 只编译代码：生成 `web/build/client`、`web/build/server/render.mjs`
及其分块文件，以及 `web/dist-admin` 和 `web/dist-ai/worker.mjs`。它不读取 SQLite，不导出内容，也不生成
`web/dist`；即使数据库尚未创建，代码编译也能完成。页面组件或依赖改变后重新编译
并部署这些产物；只新增、编辑、发布或撤回内容无需重新运行 Vite。

运行部署包含：`monoblog-api` 与 `monoblog-publish` 两个已编译的 Rust 程序、
`web/build`、`web/dist-admin`、`web/dist-ai`、Node.js，以及 renderer 和 AI worker 的生产依赖 `node_modules`。
Markdown、Mermaid、jsdom 和 React 等运行依赖已列在 `web/package.json` 的
`dependencies` 中。安装生产依赖属于代码部署步骤；可在准备部署目录时使用
`pnpm install --prod --frozen-lockfile`，或从构建环境交付完整的生产依赖目录。
`render.mjs` 及其动态分块都使用 `.mjs`，运行时不依赖源码、TSX 加载器或
前端编译配置。生产依赖安装时使用仓库的 `package.json` 与 `pnpm-lock.yaml`；
内容发布进程不会执行 `pnpm`、`vite`、依赖安装或 `cargo`。

可用 `MONOBLOG_WEB_DIR` 将整个前端部署目录放在仓库以外。例如：

```bash
DATABASE_URL=sqlite:/srv/monoblog/blog.db \
MONOBLOG_WEB_DIR=/srv/monoblog/web \
PUBLISH_BIN=/srv/monoblog/bin/monoblog-publish \
NODE_BIN=/usr/bin/node \
BUILD_SITE_URL=https://example.com \
COOKIE_SECURE=true \
/srv/monoblog/bin/monoblog-api
```

部署目录应由服务账号写入。可以把整个站点反向代理到 Rust 服务；也可以让静态服务
指向 `<MONOBLOG_WEB_DIR>/dist`，并通过同源反代访问 `/api`、`/admin` 和 `/uploads`。
`dist-admin` 独立于公开站 release。
部署的目录、生产依赖和配置先准备齐全，再执行首次内容发布。

### 文章写入并发保护

管理 API 返回文章的整数 `revision`。更新、删除、发布和撤回已有文章时，调用方必须传
`If-Match: "<revision>"`，其中整数来自此前读到的该篇文章或最近一次成功的写入响应。
缺少版本返回 HTTP 428，版本已变返回 HTTP 412；应重新读取、比较差异之后再操作，不应
自动用最新版本重试并覆盖。新建文章无此要求。旧版调用方需随新版 API 一同升级。
后台编辑器遇到冲突会保留输入，本地草稿恢复副本使用当前服务器 revision 标记基线，
在输入停顿、持续输入检查点或页面离开时写入。旧版恢复副本仍可手动恢复，但会提醒先核对。

## 内容发布

文章编辑器默认所见即所得，可切换「源码」或「双栏」，切换不改写原文。
后台顶部的主题小按钮显示图标和当前模式，点击依次切换「自动 → 白色 → 黑色 → 护眼 → 自动」；默认自动，实时跟随系统明暗设置，
护眼使用暖色背景与柔和文字。已有手动黑白选择继续保留，偏好保存在当前浏览器。
后台页面、编辑器、抽屉和 AI 聊天统一使用随主题变化的细滚动条：透明轨道、圆角滑块，悬停和拖动时更明显；系统强制颜色模式保留原生外观。
右侧宽度小按钮点击依次切换「窄宽 → 半宽 → 全宽 → 窄宽」；两个按钮的悬停提示说明当前模式和下一模式，偏好保存在当前浏览器。显示设置、查看前台和登出统一使用 28px 小按钮与 16px 图标。
文章设置默认收起，点击右下角「文章设置」打开右侧抽屉；收起后保留输入和正在进行的上传。
登出先确认未保存的修改；重新验证登录态或网络失败时保留正在编辑的正文。
正文图片上传保留开始时的插入位置；上传中替换正文或切换编辑模式会提示重新添加，避免覆盖后续输入。
工具栏提供加粗、斜体、删除线、高亮、标题、引用、列表、任务、代码、表格、链接、图片、颜色、
公式和撤销/重做。选中正文可使用悬浮快捷工具。数学输入使用 MathLive 可视化组件和符号
键盘，并支持 LaTeX；公式以 `$...$` 或 `$$...$$` 存储，用 KaTeX 静态渲染到公开站。
编辑器和设置抽屉都可修改文章信息。封面支持上传、更换、粘贴、拖入、从相册选择或填写图片地址。
封面独立保存，不插入 Markdown 正文，使用后台配置的本地或 S3 存储。
标签可以在编辑页输入名称后按 Enter 或点击「创建并选中」，创建完成即选中，随文章保存。
中文标题会自动预览拼音 slug（如「中文标题」→ `zhong-wen-biao-ti`）；手填中文 slug
离开输入框时也会转成拼音。可手动改写或点击「自动生成」，新文章重名自动追加数字后缀。
多音字使用默认单字读音；已发布过的文章链接固定，改标题或撤回不改变链接。

所见即所得中，在段落起始输入 `/` 打开块样式菜单，可输入名称筛选、用上下方向键选择，
Enter 确认，Escape 取消。支持正文、六级标题、列表、任务、引用及代码块。
输入 `#`–`######`、`-`、`1.`（也支持 `1)`）、`>`、`- [ ]` 或三个反引号加语言（如 `rust` 或 `[rust]`），按 Enter 转成对应块；
`**`、`--`、`==`、单反引号加 Enter 分别进入加粗、删除线、高亮和行内代码模式。
带内容的简写也可回车转换，例如 `## 标题`、`- 内容`、`3. 内容`、`> 引用`；有序列表保留起始编号，后续 Enter 续写下一项，空项再 Enter 退出列表。
句子中的 `**加粗**`、`*斜体*`、`~~删除线~~`、`~删除线~`、`-删除线-`、`--删除线--`、`==高亮==` 和单反引号包裹的行内代码输入完整语法后按空格确认（也支持浏览器生成的不换行空格），无需回车；粘贴完整 Markdown 仍立即生效。可在一行混用，并保留已有的格式、链接和图片。删除线别名保存为标准的 `~~删除线~~`。
普通单词、日期和 URL 中的横线保留原样；中文输入法提交后同样用空格确认，组合输入过程中不转换。行内格式经空格确认后 Enter 正常换行，后续文字恢复普通输入。下划线写法 `_斜体_`、`__加粗__` 与嵌套格式也支持。
`[文字](地址 "标题")`、`![说明](图片地址 "标题")`、`<https://example.com>`、`<writer@example.com>`、`$行内公式$` 和 `<color=red>文字</color>` 同样在完整语法后按空格确认；标题可省略。转换支持单步撤销和重做。
行内格式末尾按右方向键可退出格式，后续输入普通文字；不会向正文添加占位空格。格式内部仍逐字移动，Shift/修饰键方向操作沿用原有选择和移动行为。选中的图片或公式可按右方向键移到节点后继续普通输入。
编辑生成的有序、无序和任务列表采用紧凑格式，普通列表项与嵌套列表不额外插入空行；同一列表项的独立段落等必要 Markdown 分隔仍保留。未编辑的原始 Markdown 在模式切换时保持原样。
高亮以 `==文字==` 保存并在预览、公开站渲染；删除线简写转换后保存为标准 `~~文字~~`。

源码开头支持 `<metadata>`，内容采用 YAML，和文章设置双向同步，发布时不出现在正文。
`category: #notes` 指定已有分类 slug；分类名称和逗号分隔的标签可在保存时创建。
摘要可用单行文字或 `|` 多行块，两种写法选其一；重复字段或无效 YAML 会阻止保存并保留原文。
未知元信息字段和注释会保留，后端确定的永久链接（含重名后缀）会写回 `slug`。

```markdown
<metadata>
title: 我的文章
slug: wo-de-wen-zhang
summary: |
  第一行摘要
  第二行摘要
cover: /uploads/media/cover.png
category: #notes
tags: Rust, 随笔
</metadata>

# 我的文章

正文可以有 <color=red>简单颜色和 **加粗**</color>，以及 $E=mc^2$。
```

颜色支持安全的常用色名、十六进制、RGB/RGBA；代码示例中的自有语法保持原样。
不支持的 HTML/自有块在所见即所得中保留为可编辑原文块，不会在切换或编辑其它段落时丢失。

普通相册可在新建或「编辑信息」中填写名称和描述，列表与详情展示描述，搜索同时匹配名称、描述和链接。
后台相册和照片统一使用缩略图列表，悬停或键盘聚焦缩略图可查看较大的静态预览，点击打开大图或播放器。
照片优先显示已记录的拍摄时间，没有有效拍摄时间则显示创建时间，按该时间从新到旧排列；拍摄时间可在照片「编辑」中修改。
相册封面在「编辑信息」中从已有照片选择，保存后生效；照片列表只保留编辑和删除操作。
支持 JPEG、PNG/APNG、WebP、GIF、AVIF、BMP、ICO、HEIC/HEIF、TIFF，以及 MP4、MOV、WebM、M4V 短视频。
照片保留原件并生成大图和缩略图；GIF、APNG、动画 WebP 在单张页保留动画，后台列表和公开网格使用静态缩略图。
HEIC/HEIF、TIFF 或浏览器不能解码的图片在 API 生成 WebP 预览；短视频生成兼容的 H.264/AAC MP4 和封面。
单文件上限 50 MiB，短视频最长 120 秒。后台与公开站都提供播放控件和原件下载，视频不会自动播放。
Live Photo 请从照片应用导出「未修改的原件」，一次选中同名的 HEIC/JPEG 与 MOV，自动合并为一条实况照片；
静态原件、MOV 原件和网页播放 MP4 分别保留，单独上传的 MOV 则按普通视频处理。

上述服务端转换需要安装 ImageMagick（启用 HEIC、AVIF、WebP、TIFF 解码）及 FFmpeg（含 libx264/AAC）并让 API 可执行。
macOS 可用 `brew install imagemagick ffmpeg`；短片转换已在 FFmpeg 7.1 验证，输出保持显示比例并使用方形像素。
部署环境也须提供这些工具；缺少工具或文件解码失败会明确提示，普通可解码照片仍可直接上传。
转换在私有临时目录执行，限制并发、内存、尺寸和超时；不会把媒体转换放进网站发布流程。
测试素材和可复现下载/验证命令见 [媒体测试说明](scripts/media-fixtures/README.md)。

后台「相册」固定提供默认「文章相册」，即使没有图片或公开开关关闭也可查看。
它自动收集文章图片，不需要手动创建或上传；管理员可编辑名称、描述与公开状态，
点击「保存并更新网站」后自动发布，更新失败时可以单独重试。
新旧数据库启动时均补齐默认名称和描述，迁移保留已有公开状态和自定义内容。

文章相册在公开网站默认隐藏。在相册中编辑公开状态，或在后台「设置」勾选「显示文章相册」，保存并更新网站后，
公开站「相册 → 文章相册」（`/article-images/`）自动汇总所有已发布文章的封面和
正文图片，按文章发布时间倒序排列。同一文章重复使用同一张图只显示一次；多篇
文章使用同一张图时分别保留文章来源。点击图片查看大图，再点「阅读原文」进入文章。
草稿、导航页、未引用的上传文件不会进入文章相册。
普通相册的看图弹窗在宽屏默认打开信息栏，窄屏可点「媒体信息」展开。直方图依据可读取的预览像素近似计算，不是 RAW 直方图。浏览器仅在显示信息时按需读取公开原图头部（至多 512 KiB）；不读取 GPS、设备序列号或作者字段。原图没有 EXIF、格式不支持或图片存储未开放跨域读取时，信息栏保留可取得的项目并说明缺失；这不会影响图片展示或视频播放。

### 公站相册地点（可选）

暗房右侧的地点卡仅使用明确列入 `web/src/lib/photo-inspector/public-locations.json` 的**公开约略位置**，不从原图 EXIF 读 GPS。文件默认为空；例如要将相册 `coast` 中编号 `42` 的照片标记在里斯本附近，可加 `{"coast/42":{"name":"里斯本附近","lat":38.72,"lon":-9.14}}`，然后重新构建和发布。最好填写城市或地区代表点，而不是精确拍摄点。页面会将输入限制在两位小数。

内嵌地图使用 [Natural Earth 1:50m 陆地数据](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_50m_land.geojson)（[公有领域](https://www.naturalearthdata.com/about/terms-of-use/)），以量化、差分压缩后的轮廓包随站点提供；只有点击“打开地图”才访问 OpenStreetMap。地点卡与原图下载相互独立：如果公开原图本身带 GPS，访客下载后仍可读到，发布前应使用去除位置元数据的公开副本。

关闭开关并更新网站后，文章相册入口、索引、大图页面和 sitemap 链接都会移除，
旧相册页面返回 404。旧版快照缺少此设置时同样默认隐藏。

发布、修改、撤回或删除文章时，相册随网站一起更新，不需要再次上传或维护照片。
没有变化的页面继续复用发布缓存；只改文字且图片不变时，不重建文章相册。
新增封面字段由启动时的数据库迁移自动补齐，已有文章和手动相册保持可用。

后台编辑页或文章列表点击「发布」，保存成功后自动更新网站。修改已发布文章、撤回
和删除已发布文章也会同步网站；保存未发布草稿不会更新网站。网站更新失败时内容
仍保留，页面明确提示失败并提供独立重试，不会重复创建文章或重复删除。

「设置」页的手动更新按钮用于设置变更和维护；日常写文章无需再去设置页操作。
也可直接运行已编译的发布程序：

```bash
./target/release/monoblog-publish \
  --db /path/to/blog.db \
  --web-dir /path/to/monoblog/web
```

在开发仓库也可用便捷入口；它调用已编译的 `monoblog-publish`，不重新编译：

```bash
cd web
MONOBLOG_DB=/path/to/blog.db BUILD_SITE_URL=https://example.com pnpm publish:site
```

`--db` / `--web-dir` 优先于环境变量，路径可以包含空格。后台发布始终读取 API
实际使用的数据库，避免另一个 `MONOBLOG_DB` 指向错误的库。

发布流程：Rust 从 SQLite 的一致快照导出内容 → Node 运行已编译 renderer →
在 `<web>/releases/release-*` 中生成或复用并校验完整 HTML/XML 与已编译资源。未配置
`SYNC_CMD` 且后台启用了网站 S3 同步时，先从这个暂存目录同步到 S3；成功后才原子切换
`<web>/dist` 的相对符号链接。自定义 `SYNC_CMD` 和 `PURGE_CMD` 在本地激活后执行。

首次遇到实体 `dist` 目录时会保留为旧 release。新 release 从空目录生成，已撤回
或删除的页面不会残留；旧版带哈希资源会保留，供已经打开的页面继续加载。代码
产物的内容和修改时间保持不变。内容渲染、运行时配置或激活前的内置 S3 同步失败
不会替换当前本地站点。自定义同步/刷新钩子普通失败时，发布器回滚本地激活状态；
强制终止与远端部分更新的限制见下方已知限制。

增量缓存位于 `<web>/.render-cache.json`，包含 Markdown 渲染结果、页面输入/输出
指纹及对应的 release，权限为 `0600`。它不进入公开 `dist` 或站点同步目录，只在
新 release 成功激活且同步/刷新钩子成功后原子提交。缓存缺失、损坏或与当前
release 不匹配时安全回退到重新渲染；数据库仍是内容的来源。

未变的 HTML/XML 与资源从旧 release 通过硬链接或保留修改时间的复制复用；同样
内容重复发布为零页面渲染，SHA-256 和 mtime 保持不变。仅修改一篇正文、固定摘要
且更新时间仍在同一天时，只渲染该文章；摘要、标题、导航、列表或站点配置变化
会更新依赖它们的页面。renderer 及编译时锁定的依赖指纹变化会使缓存失效。发布后的
release 文件应保持只读，不要原地编辑它们。

产物包含：首页及 `/page/2/`…、`posts/<slug>/`、`tags/`、`categories/`、
`archive/`、`pages/<slug>/`、`albums/` 三级页面、`feed.xml` 和 `sitemap.xml`。
Markdown 是数据库中的原文；HTML 和 XML 是内容发布时生成或复用的派生产物，不再
写入 `src/content`、`.prerender` 或通过 `fixup` 移动构建产物。

渲染特性默认零客户端 JavaScript，表格排序、代码复制/折叠和评论区按需注入
已编译的渐进增强资源：

- 表格：横向滚动、斑马纹、表头排序。
- Mermaid：内容发布时转内联 SVG；渲染失败降级为代码块并计入警告。
- 代码：发布时高亮，支持语言标签、复制按钮及超过 30 行折叠。
- 标题锚点、文章目录和安全外链。

Tailwind 在代码编译时扫描源码。文章正文中任意新增的 utility 类不会在内容发布时
自动生成 CSS；默认 Markdown 输出使用代码中已有的固定样式。修改样式需重新编译代码。

`SYNC_CMD` 优先于内置的 `aws s3 sync`：内置 S3 同步读取激活前的暂存目录，
自定义命令读取激活后的 `dist`。未启用网站 S3 同步时只发布到本地；旧环境变量部署
仅在没有后台存储记录时沿用原来的 `S3_BUCKET` 同步行为。
`PURGE_CMD` 为本地激活后执行的可选 CDN 刷新钩子。为兼容原有 `web/dist` 命令，钩子
在前端部署目录的父目录运行；任意部署目录名称应使用自动传入的绝对路径
`MONOBLOG_DIST`，例如：

```bash
MONOBLOG_DB=/path/to/blog.db \
SYNC_CMD='rsync -av "$MONOBLOG_DIST/" user@host:/var/www/' \
./target/release/monoblog-publish --web-dir /path/to/monoblog/web
```

成功发布输出 `PAGES=n`、`WARNINGS=n`、`RENDERED=n`、`REUSED=n`、`REMOVED=n`。
`PAGES` 只统计 HTML；后三项统计 HTML/XML，因此 `RENDERED + REUSED = PAGES + 2`
（包括 `feed.xml` 与 `sitemap.xml`），资源不计入文件统计。内容不变时也保留原 RSS
生成时间。后台记录成功、失败、耗时及日志，保留最近 20 条记录；设置页显示更新与
复用文件数量。Unix 下发布器通过部署目录 `.publish.lock` 将 CLI/API 发布串行化，
崩溃自动释放；API 同时保留请求并发保护、10 分钟超时和子进程组清理。

## 接口一览

管理 API（`/api/admin/*`，需登录会话；JSON snake_case）：

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | /api/admin/login · /api/admin/logout | 单账号登录/登出（限速） |
| GET/POST | /api/admin/posts | 列表（status/q/分页）· 新建 |
| POST | /api/admin/slug | 预览拼音 slug，`{text}` → `{slug}`，最多 1000 字符 |
| GET/PUT/DELETE | /api/admin/posts/:id | 详情（含 tags 与 revision）· 更新/硬删除（需 If-Match） |
| POST | /api/admin/posts/:id/publish · /unpublish | 发布/撤回（需 If-Match） |
| GET | /api/admin/pages | 导航页（is_page=1）列表 |
| POST | /api/admin/pages/reorder | `{ids}` 完整导航页 ID 顺序，事务校验并更新；返回 `{pages}` |
| GET/POST · PUT/DELETE | /api/admin/categories[/:id] | 分类管理 |
| GET/POST · PUT/DELETE | /api/admin/tags[/:id] | 标签管理 |
| POST | /api/admin/tags/merge | 标签合并 {from_id,to_id} |
| POST | /api/admin/media/sign | 本地会话上传 URL，或启用 S3 后的预签名 PUT |
| POST | /api/admin/media/prepare/:kind | image/video 原始二进制，最多 50 MiB；返回 metadata、large、thumb 和可选 video 的 multipart 预览文件 |
| PUT | /api/admin/media/local/*key | 本地文件上传（需登录，最多 50 MiB） |
| POST | /api/admin/media/complete | 上传后登记 |
| GET/PUT | /api/admin/storage | 存储配置，凭证只写不回显 |
| GET/POST · PUT/DELETE | /api/admin/albums[/:id] | 相册管理 |
| GET/POST | /api/admin/albums/:id/photos | 照片列表/登记 |
| PUT/DELETE | /api/admin/photos/:id | 改说明/排序/移动相册/删除 |
| POST | /api/admin/albums/:id/cover | 设封面 |
| GET | /api/admin/comments?status= | 审核队列（含 post_title） |
| POST | /api/admin/comments/:id/approve\|reject\|spam | 审核 |
| POST | /api/admin/comments/batch | 批量 {ids,action} |
| GET/PUT | /api/admin/settings | 站点设置（5 键白名单） |
| POST · GET | /api/admin/build · /api/admin/builds | 原生内容发布/发布历史 |

公开 API：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | /api/public/posts/:slug/comments | 已通过评论（未开启则 404） |
| POST | /api/public/posts/:slug/comments | 提交（pending，不回显） |

## 测试

开发规范见 [AGENTS.md](AGENTS.md)。源码按业务职责组织，入口仅负责启动和装配；
较长测试放在独立测试模块。CI 会检查手写源码、测试和配置的 500 行限制，锁文件、
依赖目录和构建产物不参与行数检查。

```bash
node scripts/check-source-lines.mjs
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --all-features --locked -- -D warnings
cargo test --workspace --locked
cd web
pnpm install --frozen-lockfile
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm build
pnpm audit
cd ..
cargo build --workspace --locked
node scripts/smoke-test.mjs --skip-code-build
# 已准备媒体素材和原生转换工具时，验证格式导入、原件和公开播放
node scripts/media-smoke.mjs
```

如需运行 CI 中的响应式浏览器集成，请先在 `web` 安装
`pnpm exec playwright install --with-deps chromium webkit`（Linux），并在仓库根目录执行
`node scripts/smoke-test.mjs --skip-code-build --browser`。测试使用相同的临时部署，
覆盖桌面、窄窗口、Android / iPhone 模拟视口，以及 iPad 横竖屏模拟视口下的
公开站导航与阅读、后台文章设置、编辑及草稿恢复。浏览器引擎与模拟视口不等于实机验收。

前端使用 Oxlint 检查默认正确性规则，Oxfmt 统一格式；CI 同步执行这两项检查。
在 `web` 中运行 `pnpm lint:fix` 自动修复可修复的问题，`pnpm format` 写入格式化结果。
构建产物、发布目录、渲染缓存和内容快照不参与检查，锁文件不做手工格式化。

CI 将依赖安全审计与代码/集成验证分为独立任务。审计运行 `pnpm audit` 和
`cargo deny --locked --all-features check advisories`，每次提交和每周按相同锁文件检查，
不阻止并行构建和集成验证。原有 `check` 汇总两者，任何任务失败、取消或跳过均不通过。
RustSec 命中应区分实际启用功能与锁定版本，升级后验证签名、数据库与旧会话兼容；
不要靠忽略公告解决。第三方 CI Action 固定提交 SHA。
`web/pnpm-workspace.yaml` 拒绝发布未满一天的 npm 依赖；仅对仍请求受影响
KaTeX、Undici、postcss-selector-parser 的路径用正式修复版。上游版本出危险范围后删除覆盖并重验。
相册 EXIF 解析器保持固定版本、按需加载和前缀读取；更换它之前先用损坏 JPEG、
忽略 Range 的响应及取消请求等用例验证，不因为发布日期较旧而草率替换。
ProseMirror history 1.5.1 / view 1.42.6 暂固定（包括传递 view），避免撤销选择
书签和中文 IME 的回归；下一次升级先跑写作历史、格式快捷键和组合输入测试。
jsdom 跨主版本和不同格式化结果的 Oxfmt 升级分开验证，不混入业务补丁。

`smoke-test.mjs` 使用临时数据库和隔离的 `MONOBLOG_WEB_DIR`，不改项目中的
`dist`。默认先执行一次 `pnpm build`，并验证编译不会打开不存在的数据库；上面的
检查与 CI 已提前编译一次，因此传 `--skip-code-build` 避免重复。随后验证：

- 登录、分类/标签/文章/导航页/相册、评论提交及审核、公开 CORS 和后台 CSRF。
- 默认本地上传/登记/公开读取，后台 S3 配置及模式切换，凭证不进入响应或公开页面；
  `aws` 也被哨兵阻止，验证不触发云同步。
- CLI 与后台连续内容发布；编译后新增文章可见，撤回和删除的旧页面消失，`removed > 0`。
- 相同 CLI 发布 `rendered = 0`、`reused = HTML 数 + 2`；固定摘要、同日更新时间下
  只修改正文 `rendered = 1`，其余 HTML/XML 和资源的 SHA-256 与 mtime 保持不变。
- renderer、manifest 和浏览器资源的 SHA-256 与修改时间不变；运行环境用哨兵
  拒绝 `pnpm`、`vite`、`cargo` 等编译/安装工具。
- 缓存权限为 `0600` 且不进入公开站；无效发布配置及人为置入的遗留坏数据导致
  失败时，旧 `dist` 链接、内容与私密缓存保持不变，项目目录中的站点与缓存不受污染。
- 同一个 HTTP 服务可访问首页、文章、feed 和带哈希资源；启动后首次发布与后续
  release 切换立即生效，撤回/删除页面返回 404，私密缓存和 renderer 不可访问。
- Mermaid SVG、后台深链及带哈希后台资源可用。

对象存储与 CDN 配置在测试中清空，不触发真实同步或刷新。GitHub Actions 运行
完整 Rust/frontend 检查及上述集成测试。

## 2026-10-04 审查与升级

| 范围 | 已修复的问题 |
|---|---|
| 依赖与工具链 | Rust 直接依赖升级到稳定版，集中 workspace 版本；SQLx 0.9/Argon2 0.6/rand 0.10/sha2 0.11/hmac 0.13 API 迁移；保留旧密码哈希兼容；提交 Cargo/pnpm 锁，补齐 hast/vfile 直接声明，修正过低的 Node 要求 |
| 文章数据 | 文章及标签多步更新缺事务；并发 slug 冲突及后缀超长；只改标签未刷新更新时间；撤回后可改永久链接；重新发布覆盖首次发布时间；PATCH 不能清空分类 |
| 相册与媒体 | 移动照片留下旧封面；设置封面与移动的竞争；PATCH 无法清空拍摄时间；非法日期进入数据库后阻断构建；不安全 URL；空缩略图兜底 |
| 评论 | 并发绕过每小时配额；限频查询缺索引；大批量审核超过 SQLite 参数上限；公开评论跨源预检失败；客户端重复初始化、重复提交 |
| 鉴权与配置 | Argon2 阻塞异步工作线程；登录哈希无并发上限；限流记录不清理；账号播种竞争；会话有效期缺校验；数据库鉴权异常误报 401；CSRF；HTTPS Cookie；代理 IP；设置批量保存不原子 |
| S3 | path-style 签名遗漏 bucket；endpoint 路径前缀及公共 URL 错误；带点桶的 TLS 域名；非法配置、文件名长度与 Debug 凭证暴露 |
| 后台写作 | 登录状态竞争及 401 不清状态；会话过期丢失编辑内容；切文章残留旧状态；上传旧闭包覆盖输入；保存期间编辑被误标为已保存；发布仅改数据库未上线；网站更新失败丢失反馈或重试重复创建；已发布文章保存草稿无效；纯中文自动 slug 非法；图片上传 kind/album_slug 契约错误 |
| 后台管理 | 排序原子提交及回滚；旧列表覆盖新列表、改名回写到其它编辑会话；设置保存与发布互斥；封面选图重试和静态地址；异常拍摄日期回退；导航页响应字段错用导致页面不可用；开发服务器深链刷新 404；同序号无法重排；列表请求竞争；设置加载失败仍允许覆盖；拍摄时间时区偏移；createImageBitmap 缺失的 fallback 无效；原图扩展名丢失 |
| 编辑与阅读 | 公式/原文/颜色等剪贴板往返；上传起始选区映射；登出前草稿保护；Tab 删除选中文字及 Shift+Tab 无效；普通文本粘贴/拖拽被拦截；排序把空值当 0；代码复制失败缺反馈；渐进增强重复绑定 |
| Markdown/构建 | 浏览器错误引入 Node/jsdom 渲染器；Mermaid 错误图残留；高亮警告未汇总；编辑器依赖拖慢登录首屏；内容/路径/分页校验不足；feed/sitemap 基地址错误 |
| 导出与发布 | 数据库前缀重复、缺库默默生成空站；读取无一致快照、JSON 非原子写；重复导出及数据库路径含空格失败；旧程序路径优先；内容发布错误重编译前端及每次全站重渲染；旧页面残留及失败覆盖站点/缓存；并发发布、超时遗留进程、日志无限增长、中文警告漏计 |

审查包含全部源码、迁移、构建脚本和依赖声明；回归与集成验证覆盖确认的问题。
测试通过不能证明项目不存在其他问题。pnpm 的发布时间策略会暂缓过新的传递依赖，
不使用测试版依赖或关闭默认策略来强制更新。

## 约定（来自计划书，不再讨论）

- 只按 SQLite 写普通 SQL，不做跨库抽象层；时间一律存 UTC ISO8601 文本，时间计算放 Rust 侧。
- 主键自增整数；slug 唯一、发布后锁定；删除为硬删除，靠备份兜底。
- 会话只存 token 的 SHA-256；Cookie HttpOnly；评论只存 IP 的 SHA-256。
- Markdown 是唯一真相源：库里只存原文，HTML 永远是内容发布时的派生产物。

## 已知限制

- 未启用 S3 时使用本地文件存储；S3 和 CDN 仍需有效配置。明确启用但配置无效时
  返回错误，不会静默把本应上传到 S3 的文件改存本地。
- Mermaid 在 Node 内容渲染中的文本度量是启发式的，复杂图表版式可能与浏览器略有出入。
- Mermaid 部分按需加载的图表模块较大，后台构建仍会提示 chunk 大小。
- 原生发布目前只支持 macOS、Linux 等 Unix 平台，非 Unix 平台明确拒绝发布。
  CLI 与后台共用部署目录 `.publish.lock`，跨进程串行化发布，进程退出时自动释放。
- 自定义同步/刷新钩子在本地激活后执行；若此时被强制终止（例如 `SIGKILL`），
  发布器无法运行回滚清理，不保证本地恢复旧 release。普通钩子失败会执行回滚；
  对象存储或自定义远端同步可能已部分更新，本地符号链接不提供远端原子性。
- 后台主题、设置抽屉和编辑器快捷输入已通过本地浏览器验收；真实 S3/CDN 尚未联调，
  复杂 Mermaid 图表仍需结合实际内容检查。
- Live Photo 导入按同名照片与 MOV 配对，须同时选中两个原件；不支持把单个 Apple Photos 项目直接拖成实况照片。
- 公开站评论区、表格排序、代码复制是仅有的三处客户端 JS（渐进增强），其余页面零 JS。
