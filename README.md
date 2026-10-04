# monoblog

个人博客系统（单人自用）：Rust 底座 + React 预渲染静态前台 + SPA 写作后台。
计划书见 `~/workspace/your_files/blog-system-plan/blog-system-plan.pdf`。

## 一句话

- **公开站**：构建期生成的**多页静态站**（非 SPA），Vite + React + TS + Tailwind，
  Markdown 在构建时经 remark/rehype 渲染（含表格增强、Mermaid 转 SVG、代码高亮）。
- **后台**：SPA 写作台（`/admin`，由 Rust 服务托管），Markdown 编辑 + 实时预览、
  图片粘贴直传 S3、一键发布。
- **Rust**：Axum API（管理/评论/上传签名/构建触发）+ SQLite + 内容导出 JSON。
- **评论**：自建，站点级总开关默认**关闭**，可逐篇文章开启，人工审核后展示。
- **相册**：独立于文章，后台上传管理，前台三级浏览页。

## 目录结构

```
monoblog/
├── Cargo.toml              # workspace（core / api / export）
├── scripts/publish.sh      # 一键发布：export → vite build → 同步 S3 →（可选）刷 CDN
├── crates/
│   ├── core/               # 数据模型、SQLite 访问、S3 SigV4 presign、Markdown(Rust 侧已废弃)
│   │   ├── migrations/     # 0001_init.sql / 0002_p2.sql（albums/photos/comments/media/settings）
│   │   └── src/            # db/models/posts/auth/categories/tags/comments/albums/media/settings/s3/slug
│   ├── api/                # monoblog-api：Axum 服务（管理 API + 公开评论 API + 托管后台 SPA）
│   └── export/             # monoblog-export：已发布内容 → web/src/content/content.json（v2）
└── web/                    # 前端（Vite 8 + React 19 + TS strict + Tailwind v4）
    ├── vite.config.ts      # 公开站 MPA 构建
    ├── vite.admin.config.ts# 后台 SPA 构建 → dist-admin/
    ├── admin.html
    ├── src/
    │   ├── main.css
    │   ├── content/        # content.json（构建时生成，gitignored）
    │   ├── lib/           # content.ts（v2 类型）/ markdown.ts（构建时渲染管线）/ mermaid-node.ts
    │   ├── components/     # Layout 等
    │   ├── pages/          # HomePage / PostPage / ArchivePage / TagPage / CategoryPage / AlbumPages…
    │   ├── comments.ts     # 评论岛（仅评论开启的文章页注入）
    │   ├── enhancements/   # table-sort.ts / code-tools.ts（渐进增强小脚本，按需注入）
    │   └── admin/          # 后台 SPA：路由守卫/写作台/内容管理/相册/评论审核/设置/发布
    └── scripts/
        ├── prerender.tsx     # 薄入口
        ├── prerender-lib.tsx # buildSite：content.json → .prerender/**.html + feed.xml + sitemap.xml
        └── fixup.mjs         # 构建后处理：产物上移到 dist/
```

## 前置要求

- Rust stable（`rustup`）+ C 编译器（sqlx 内置 SQLite 需要）
- Node.js 18+

## 后端（Rust）

```bash
cd ~/workspace/monoblog
cargo build

# 首次启动：设置管理员口令（>= 8 位），自动建库 + 跑迁移 + 播种账号
ADMIN_PASSWORD='你的口令' ./target/debug/monoblog-api
```

环境变量：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `DATABASE_URL` | `sqlite:monoblog.db` | SQLite 路径 |
| `ADMIN_PASSWORD` | 无 | 仅首次启动播种账号时需要 |
| `PORT` | `3000` | 监听端口 |
| `S3_BUCKET` | 无 | 图床/站点桶（未设则上传签名接口 503，构建同步跳过） |
| `S3_REGION` | `us-east-1` | |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | 无 | S3 凭证（只放环境变量/secret 管理，不进代码） |
| `S3_ENDPOINT` | 无 | 可选，兼容 S3 协议的对象存储 |
| `S3_PUBLIC_BASE` | `https://{bucket}.s3.{region}.amazonaws.com` | 公开访问基地址 |
| `PUBLISH_SCRIPT` | 自动查找 `scripts/publish.sh` | 一键发布脚本路径覆盖 |
| `MONOBLOG_DB` | （publish.sh 透传） | 发布时导出用的库 |

登录限速：同一 IP 5 分钟内超过 10 次登录尝试 → 429。
评论提交限频：同一 IP 每小时最多 10 条；内容 ≤ 2000 字、链接数 ≤ 3。

后台 SPA 访问：`http://localhost:3000/admin/`（由 API 进程托管 `web/dist-admin`，
需先 `cd web && npm run build:admin`）。

## 前端构建（发布流程）

```bash
cd web
npm install

# 一条命令：Rust 导出 JSON → React 预渲染 → Vite 打包 → dist/
# 默认读 ../monoblog.db；MONOBLOG_DB 可换库；BUILD_SITE_URL 给 feed/sitemap 用域名
MONOBLOG_DB=/path/to.db BUILD_SITE_URL=https://example.com npm run build
```

产物在 `web/dist/`：首页（含分页 `/page/2/`…）、`posts/<slug>/`、`tags/`、
`categories/`、`/archive/`（时间轴）、`/pages/<slug>/`（自定义导航页）、
`/albums/` 三级、`feed.xml`、`sitemap.xml`。

渲染特性（全部构建时完成，默认**零客户端 JS**；只有表格排序、代码复制/折叠、
评论区这三处按需注入极小脚本做渐进增强）：

- 表格：横向滚动容器、斑马纹、可排序表头
- Mermaid：构建期转内联 SVG（失败则退化为代码块 + 构建警告，不中断）
- 代码：构建期高亮、语言标签、复制按钮、>30 行折叠
- 外链自动 `rel="noopener"`、标题锚点、文章目录 TOC

## 一键发布

后台「设置」页点「一键发布」，或：

```bash
MONOBLOG_DB=/path/to.db SYNC_CMD='rsync -av web/dist/ user@host:/var/www/' ./scripts/publish.sh
```

流程：export → `npm run build` → 同步 `web/dist`（`SYNC_CMD` 优先，否则
`aws s3 sync web/dist s3://$S3_BUCKET/site/ --delete`，未配则跳过）→
`PURGE_CMD`（可选，CDN 刷新钩子）。每次构建写 `PAGES=n` / `WARNINGS=n`，
API 记入 `build:last` / `build:history`（保留 20 条），后台可查。

## 接口一览

管理 API（`/api/admin/*`，需登录会话；JSON snake_case）：

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | /api/admin/login · /api/admin/logout | 单账号登录/登出（限速） |
| GET/POST | /api/admin/posts | 列表（status/q/分页）· 新建 |
| GET/PUT/DELETE | /api/admin/posts/:id | 详情（含 tags）· 更新 · 硬删除 |
| POST | /api/admin/posts/:id/publish · /unpublish | 发布/撤回 |
| GET | /api/admin/pages | 导航页（is_page=1）列表 |
| GET/POST · PUT/DELETE | /api/admin/categories[/:id] | 分类管理 |
| GET/POST · PUT/DELETE | /api/admin/tags[/:id] | 标签管理 |
| POST | /api/admin/tags/merge | 标签合并 {from_id,to_id} |
| POST | /api/admin/media/sign | S3 presigned PUT（未配 S3 → 503） |
| POST | /api/admin/media/complete | 上传后登记 |
| GET/POST · PUT/DELETE | /api/admin/albums[/:id] | 相册管理 |
| GET/POST | /api/admin/albums/:id/photos | 照片列表/登记 |
| PUT/DELETE | /api/admin/photos/:id | 改说明/排序/移动相册/删除 |
| POST | /api/admin/albums/:id/cover | 设封面 |
| GET | /api/admin/comments?status= | 审核队列（含 post_title） |
| POST | /api/admin/comments/:id/approve\|reject\|spam | 审核 |
| POST | /api/admin/comments/batch | 批量 {ids,action} |
| GET/PUT | /api/admin/settings | 站点设置（5 键白名单） |
| POST · GET | /api/admin/build · /api/admin/builds | 触发构建/构建历史 |

公开 API：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | /api/public/posts/:slug/comments | 已通过评论（未开启则 404） |
| POST | /api/public/posts/:slug/comments | 提交（pending，不回显） |

## 测试

```bash
cargo test        # 36 个：鉴权/限速、文章 CRUD、发布/撤回、分类标签、评论提交+审核、相册、export v2
cd web && npm test  # 36 个：markdown 渲染、页面组件、prerender 产物、评论岛
cd web && npx tsc --noEmit
```

## 约定（来自计划书，不再讨论）

- 只按 SQLite 写普通 SQL，不做跨库抽象层；时间一律存 UTC ISO8601 文本，时间计算放 Rust 侧。
- 主键自增整数；slug 唯一、发布后锁定；删除为硬删除，靠备份兜底。
- 会话只存 token 的 SHA-256；Cookie HttpOnly；评论只存 IP 的 SHA-256。
- Markdown 是唯一真相源：库里只存原文，HTML 永远是构建时派生产物。

## 已知限制

- S3 相关（上传签名、发布同步、CDN 刷新）需用户配置凭证/命令后才真实可用；
  未配置时上传明确 503、构建同步跳过，功能可编译可跑。
- Mermaid 在 Node 构建期的文本度量是启发式的，复杂图表版式可能与浏览器略有出入。
- 相册单张页直接用原图 URL（无中间"大图预览"档），点击即原图。
- 公开站评论区、表格排序、代码复制是仅有的三处客户端 JS（渐进增强），其余页面零 JS。
