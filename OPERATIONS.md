# monoblog 部署与恢复手册

适用于单人部署。先在隔离目录按本文演练，再套用到正式站。
不要把内容 JSON 导出、渲染缓存或静态 HTML 当作完整备份。

## 上线检查

- HTTPS 反代使用正确的外部 Host；配置 `COOKIE_SECURE=true`。
  仅将实际可信的反代地址加到 `TRUSTED_PROXY_IPS`，并由反代覆盖或正确追加转发地址。
- 设置 `BUILD_SITE_URL` 为对外的正式站点 origin，不带子路径。
  检查文章 HTML、feed 和 sitemap 没有生成 localhost 或预览域名链接。
- 确认 API 和原生发布程序、编译好的 renderer、管理员前端及 Node 运行依赖都来自同一部署版本。
  启用了 AI、图片转换和视频预览时，分别检查对应 worker、ImageMagick 和 FFmpeg。
- `/healthz` 只证明 API 进程可应答。`/readyz` 另检查数据库与发布所需的文件，允许首次发布前就绪。
  公站对外探针还应查看一个已知公开页面与它实际引用的带哈希资源；在隔离部署运行 `node scripts/smoke-test.mjs` 验证发布链路。

## 备份

1. 记录当前部署的代码版本、运行配置、数据库路径和媒体存储位置。配置中包含凭证的部分单独加密保管；
   SQLite 数据库也按机密处理，因为其中可能保存 AI 和 S3 凭证。
2. 用 SQLite 的在线备份 API（例如官方 CLI 的 `.backup`）生成一致的数据库副本。
   不要在服务运行时只复制主数据库文件而丢掉尚未 checkpoint 的 WAL。对副本运行
   `PRAGMA integrity_check;`，应仅返回 `ok`。
3. 备份本地 `data/uploads`，若启用 S3 也保留独立的对象副本或可恢复版本。
   站点在切换存储前后可能同时引用本地和 S3 文件，不能只备份当前启用的一侧。
   需要数据库和媒体严格对应时，备份窗口内暂停写作、上传和发布，再取数据库快照和媒体清单。
4. 将备份存到独立位置，保存时间、代码版本和校验结果。不要把备份、日志、暂存上传或私有缓存放到公开目录。

## 隔离恢复演练

1. 准备单独目录、站点 origin 和端口，恢复数据库和媒体，部署对应代码版本。
   不读取生产配置执行发布钩子，不向正式 S3 路径同步，也不清正式 CDN 缓存。
2. 启动后验证登录、查看草稿、打开一篇已发布文章和相册图。检查本地和历史 S3 URL 均可读。
3. 在隔离数据库保存测试文章，发布后检查正文、封面、RSS 和 sitemap；再撤回并确认公开页面返回 404。
   记录备份时间、可恢复到的最新内容、耗时与任何缺失资产。
4. 保留当前站点版本和明确的上一可用版本。清理旧 release 前，确认它不再作为回退目标、
   没有被公开指针引用且所需静态资源仍可用；不要直接批量删除整个 releases 目录。

## 远端发布不等于本地激活

本地版本切换和可选的 S3 同步、CDN 刷新是不同阶段。若启用远端托管，发布后分别对照
本地与用户实际访问的域名，检查目标文章和关键资源。远端失败时，保留上一组已知完整的
部署产物，先确认失败阶段再重试，不要把本地回退等同于远端回退。

### 本地发布恢复与版本清理

- 原生发布器在切换前写入私有 `.publication-pending.json`。旧 `SYNC_CMD`/`PURGE_CMD` 仍读取生效路径 `MONOBLOG_DIST`。回执持久化前中断时，下次发布或 API 启动会按锁恢复上一版及旧渲染缓存。可手工执行 `monoblog-publish --reconcile --web-dir /srv/monoblog/web`，它不会补跑钩子或探测 CDN。手工改过 `dist` 导致日志不匹配时，工具会保留现场而不是覆盖。
- `monoblog-publish --prune --keep 3 --web-dir /srv/monoblog/web` 只列出候选；增加 `--apply` 才真正删除。仅裁剪带回执的已知 release；保留生效版本、上一回退目标和最近的明确成功版本。旧目录、临时缓存和对象存储独立处理。保留所有历史哈希不是承诺；新版仅沿用上一版产物需用的资产。
- 旧版回执无数据库公开内容版本，设置页会显示无法核对；当前版本成功发布一次后即可核对。SQLite 版本只反映数据库中的静态站输入，不比较编译资源、环境变量和 CDN。
- 可选 `MONOBLOG_S3_VERSIONED=1` 仅用于内置 S3 同步已启用、且你的源站明确支持按指针选前缀的部署。发布器上传到 `site-releases/<release>/`，完成本地激活后覆盖 `site-current.json`，再执行已配置的 `PURGE_CMD`。源站必须单次解析指针再路由到同一版本，固定以 `site/` 为根的现有 CDN 不会自动切换。不开启时继续沿用 `site/` 直接同步；启用自定义同步钩子时内置 S3 同步仍禁用。指针更新失败不回退本地；网络不确定时先核对实际指针；用 `monoblog-publish --retry-s3-pointer --web-dir /srv/monoblog/web` 重试当前已上传候选的指针或未完成的缓存清理，不必重建，也不会清理生产对象。远端前缀保留策略由存储运营方管理。

## 版本发布（GitHub Actions + Changesets）
 
- 在仓库根目录执行 `pnpm install --frozen-lockfile --ignore-scripts`，运行 `pnpm changeset`，选择 monoblog 及 patch/minor/major，填写变更说明并随改动提交。
- 合并 main 后由 Changesets 创建版本 PR；版本 PR 同步根声明、Rust workspace、Cargo.lock 和 web/package.json 的版本，写入 CHANGELOG.md。版本 PR 的 CI 若需人工启动需在 Actions 中确认；不关闭现有审核门禁。
- 绝不发布 npm 包。版本 PR 合并后，构建 Linux x86_64/aarch64 安装包，验证解压后的隔离站点与校验和。仅对应 main 提交的 CI 全绿时创建 Release，完整资产上传并校验后才公开。重跑不会移动已经存在的标签或改写正式发布。
- 下载适配本机架构的 `monoblog-v<版本>-<架构>-unknown-linux-gnu.tar.gz` 和 `SHA256SUMS`，验证对应 sha256 文件或汇总清单中的该文件校验和；解压到新版本目录。包包含 Rust 二进制、编译后的 web 资源、Node 生产依赖，不包含数据库、上传、站点 release、配置凭证或 Node 运行时。运行主机需 Node 与本文所列媒体工具，Linux glibc 2.39 及以上（Ubuntu 24.04 构建环境）。
- 按前文设置 `DATABASE_URL`、`MONOBLOG_WEB_DIR`、`PUBLISH_BIN`、`NODE_BIN` 和站点 origin，先演练数据库备份及迁移，部署过程中保留旧版本。GitHub Release 不会自动改动实际网站。
