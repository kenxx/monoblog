# monoblog

个人博客系统（单人自用）：Rust 底座 + React 预渲染静态前台 + SPA 写作后台。
计划书见 `~/workspace/your_files/blog-system-plan/blog-system-plan.pdf`。

当前为**第 1 步：地基**——SQLite 建表、单账号登录、文章 CRUD 最小集、
内容导出 + 静态站构建。P1/P2（标签页、分类页、时间轴、评论、相册、Mermaid、
搜索等）一律不在本步范围。

> 说明：第 1 步曾用手写 Rust 模板做 SSG（`crates/ssg`），后按需求改为
> 现代前端管线（Vite + React + TypeScript + TailwindCSS），旧代码已删除
> （git 历史可查）。Rust 侧现在只负责导出 JSON，页面由 React 在构建时预渲染。

## 目录结构

```
monoblog/
├── Cargo.toml              # workspace（成员：core / api / export）
├── crates/
│   ├── core/               # 数据模型、SQLite 访问、Markdown 渲染（Rust 侧）
│   │   ├── migrations/     # sqlx 迁移：0001_init.sql
│   │   └── src/            # lib/db/models/posts/auth/markdown
│   ├── api/                # Axum 后台 API（monoblog-api）：登录/文章 CRUD/发布
│   └── export/             # 内容导出（monoblog-export）：已发布文章/分类/标签 -> JSON
└── web/                    # 前端（Vite + React 19 + TS strict + Tailwind v4）
    ├── package.json        # npm run build = export → prerender → vite build → fixup
    ├── vite.config.ts      # 公开站 MPA 构建（预渲染 HTML 为入口）
    ├── vite.admin.config.ts# 后台 SPA 构建/开发
    ├── admin.html          # 后台 SPA 入口
    ├── src/
    │   ├── main.css        # Tailwind 入口（+ typography）
    │   ├── content/        # content.json（构建时生成，gitignored）
    │   ├── lib/            # content.ts（类型）/ markdown.ts（remark/rehype 管线）
    │   ├── components/     # Layout 等公开站组件
    │   ├── pages/          # HomePage / PostPage（构建时预渲染）
    │   └── admin/          # 后台 SPA：main/App/路由/页面占位/api client 骨架
    └── scripts/
        ├── prerender.tsx   # React → 静态 HTML（.prerender/）
        └── fixup.mjs       # 构建后处理：dist/.prerender/* 上移到 dist/
```

## 前置要求

- Rust stable（`rustup` 安装）
- C 编译器（gcc，用于编译 sqlx 内置的 SQLite）
- Node.js 18+（`node --version` 检查）

## 后端（Rust）

```bash
cd ~/workspace/monoblog
cargo build

# 首次启动：设置管理员口令（>= 8 位），自动建库 + 建表 + 播种账号
ADMIN_PASSWORD='你的口令' ./target/debug/monoblog-api
```

环境变量：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `DATABASE_URL` | `sqlite:monoblog.db` | SQLite 路径（相对当前目录） |
| `ADMIN_PASSWORD` | 无 | 仅首次启动播种账号时需要 |
| `PORT` | `3000` | 监听端口 |

登录限速：同一 IP 5 分钟内超过 10 次登录尝试会收到 429。

## 前端构建（发布流程）

```bash
cd web
npm install

# 一条命令走完：Rust 导出 JSON → React 预渲染 → Vite 打包 → dist/
# 默认读 ../monoblog.db；用 MONOBLOG_DB 环境变量可换库
npm run build
```

产物在 `web/dist/`：`index.html`、`posts/<slug>/index.html`、
`assets/main-[hash].css`。v1 无客户端 JS，CSS 带内容哈希（可配 immutable 缓存）。

分步执行（排查用）：

```bash
npm run export      # cargo run monoblog-export → src/content/content.json
npm run prerender   # tsx：React 预渲染 → .prerender/
npx vite build      # MPA 打包（需先 prerender）
node scripts/fixup.mjs
```

其他：

```bash
npm run typecheck   # tsc --noEmit
npm run build:admin # 后台 SPA → dist-admin/（第 2 步由 Rust 服务托管）
npm run dev:admin   # 后台开发服务器（HMR）
```

## 设计要点

- **Markdown 是唯一真相源**：`content.json` 里只放原文，渲染发生在前端构建时
  （`src/lib/markdown.ts`，remark/rehype）。表格增强 / Mermaid / 代码高亮的
  扩展点已在该文件里标好，是第 4 步的事。
- **公开站非 SPA**：React 只在构建时把页面渲染成静态 HTML，线上不跑 JS
  （后台 SPA 除外，它是独立入口 `admin.html`）。
- **API client 骨架**在 `src/admin/api/client.ts`，路由与占位页在
  `src/admin/pages/`，完整编辑器是第 2 步的事。

## 走通验证（curl，后端）

```bash
# 1. 健康检查
curl localhost:3000/healthz

# 2. 登录（错误口令应 401）
curl -i -c /tmp/jar -X POST localhost:3000/api/admin/login \
  -H 'Content-Type: application/json' -d '{"password":"你的口令"}'
# → 200，并返回 Set-Cookie: session=...; HttpOnly

# 3. 新建草稿
curl -b /tmp/jar -X POST localhost:3000/api/admin/posts \
  -H 'Content-Type: application/json' \
  -d '{"title":"你好，monoblog","content_md":"# 第一篇\n\nHello **world**!","summary":"开篇"}'
# → 201，记住返回的 id

# 4. 发布（把 <id> 换成上一步的）
curl -b /tmp/jar -X POST localhost:3000/api/admin/posts/<id>/publish

# 5. 导出 + 构建静态站并查看
cd web && npm run build
python3 -m http.server -d dist 8000
# 浏览器打开 http://localhost:8000/ 应看到文章列表，点进去是正文页
```

## 接口一览（需登录会话，除登录外）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | /api/admin/login | 登录，限速 |
| POST | /api/admin/logout | 登出（清会话 + 清 Cookie） |
| GET | /api/admin/posts?status=&q=&limit=&offset= | 列表 |
| POST | /api/admin/posts | 新建（title 必填；slug 可选，不给则自动生成） |
| GET | /api/admin/posts/{id} | 详情 |
| PUT | /api/admin/posts/{id} | 更新（slug 发布后不可改） |
| DELETE | /api/admin/posts/{id} | 硬删除 |
| POST | /api/admin/posts/{id}/publish | 发布（draft → published） |
| POST | /api/admin/posts/{id}/unpublish | 撤回（published → draft） |
| GET | /healthz | 健康检查（公开） |

## 约定（来自计划书，不再讨论）

- 只按 SQLite 写普通 SQL，不做跨库抽象层；SQL 无方言依赖。
- 时间一律存 UTC ISO8601 文本（如 `2026-10-04T05:30:00Z`），时间计算放在 Rust 侧。
- 主键自增整数；slug 唯一、发布后锁定（改名需求走 P2 的重定向）。
- 会话只存 token 的 SHA-256；Cookie 为 HttpOnly。
- 删除为硬删除，靠备份兜底（备份为 P2/运维项）。

## 后续步骤（下一步，第 2 步）

按计划书第 11 章实施路线：

1. **写作闭环**：SPA 后台写作台（编辑器 + 实时预览）、图片粘贴直传 S3、
   一键发布流水线（构建 → 同步 S3 → 刷 CDN）与构建日志。
2. **内容形状**：分类/标签管理 API + 聚合页、时间轴、自定义导航页、RSS/sitemap。
3. **阅读增强**：表格增强、Mermaid、代码高亮与复制、标题目录锚点。
4. **相册与评论**：独立相册全链路；评论（默认关闭、逐篇开启、审核队列）。

生长点（第一版不实现）：站内搜索、PostgreSQL 迁移、换主题。
