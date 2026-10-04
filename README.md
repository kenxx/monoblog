# monoblog

个人博客系统（单人自用）：Rust 底座 + SSG 静态前台 + SPA 写作后台。
计划书见 `~/workspace/your_files/blog-system-plan/blog-system-plan.pdf`。

当前为**第 1 步：地基**——SQLite 建表、单账号登录、文章 CRUD 最小集、
SSG 输出静态页。P1/P2（标签页、分类页、时间轴、评论、相册、Mermaid、
搜索等）一律不在本步范围。

## 目录结构

```
monoblog/
├── Cargo.toml              # workspace（成员：core / api / ssg）
├── crates/
│   ├── core/               # 数据模型、SQLite 访问、Markdown 渲染
│   │   ├── migrations/     # sqlx 迁移：0001_init.sql（posts/categories/tags/post_tags/admin/sessions）
│   │   └── src/
│   │       ├── lib.rs      # Error 类型、utc_now_iso()
│   │       ├── db.rs       # 连接池 + WAL + 跑迁移
│   │       ├── models.rs   # Post / Category / Tag / NewPost / PostPatch
│   │       ├── posts.rs    # 文章 CRUD、发布/撤回、已发布列表
│   │       ├── auth.rs     # Argon2 口令哈希、会话 token（SHA-256 存库）
│   │       └── markdown.rs # pulldown-cmark 渲染
│   ├── api/                # Axum 后台 API（monoblog-api）
│   │   └── src/main.rs     # 登录（限速）/ 登出 / 文章 CRUD / 发布 / 撤回
│   └── ssg/                # 静态站生成器（monoblog-ssg，独立 binary）
│       └── src/main.rs     # 读已发布文章 → 渲染 → public/index.html + public/posts/<slug>/
└── README.md
```

## 前置要求

- Rust stable（`rustup` 安装，仓库用 1.99.0 验证过）
- C 编译器（gcc，用于编译 sqlx 内置的 SQLite）
- sqlite3 命令行（可选，方便直接查库）

## 构建

```bash
cd ~/workspace/monoblog
cargo build
```

产物：`target/debug/monoblog-api`、`target/debug/monoblog-ssg`。

## 运行

```bash
cd ~/workspace/monoblog

# 首次启动：设置管理员口令（>= 8 位），自动建库 + 建表 + 播种账号
ADMIN_PASSWORD='换成你的强口令' ./target/debug/monoblog-api

# 之后直接启动即可（已有账号后 ADMIN_PASSWORD 会被忽略）
./target/debug/monoblog-api
```

环境变量：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `DATABASE_URL` | `sqlite:monoblog.db` | SQLite 路径（相对当前目录） |
| `ADMIN_PASSWORD` | 无 | 仅首次启动播种账号时需要 |
| `PORT` | `3000` | 监听端口 |

## 走通验证（curl）

```bash
# 1. 健康检查
curl localhost:3000/healthz

# 2. 登录（错误口令应 401）
curl -i -X POST localhost:3000/api/admin/login \
  -H 'Content-Type: application/json' -d '{"password":"错的"}'
# 正确口令 → 200，并返回 Set-Cookie: session=...; HttpOnly
curl -i -c /tmp/jar -X POST localhost:3000/api/admin/login \
  -H 'Content-Type: application/json' -d '{"password":"你的口令"}'

# 3. 新建草稿
curl -b /tmp/jar -X POST localhost:3000/api/admin/posts \
  -H 'Content-Type: application/json' \
  -d '{"title":"你好，monoblog","content_md":"# 第一篇\n\nHello **world**!","summary":"开篇"}'
# → 201，记住返回的 id

# 4. 发布（把 <id> 换成上一步的）
curl -b /tmp/jar -X POST localhost:3000/api/admin/posts/<id>/publish

# 5. 生成静态站并查看
DATABASE_URL=sqlite:monoblog.db ./target/debug/monoblog-ssg --out public
python3 -m http.server -d public 8000
# 浏览器打开 http://localhost:8000/ 应看到文章列表，点进去是正文页
```

登录限速：同一 IP 5 分钟内超过 10 次登录尝试会收到 429。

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
