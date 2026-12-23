/**
 * 站点设置 + 一键发布。
 * 设置项（settings 表键）：site_title、site_subtitle、comments_default、
 * cdn_url、posts_per_page、article_gallery_enabled。
 * 保存到数据库后，静态页面需更新网站才生效。
 */
import { useEffect, useRef, useState } from 'react';
import { IconCheck, IconDeviceFloppy, IconRefresh, IconX } from '@tabler/icons-react';
import { adminApi } from '../api/client';
import type { BuildHistory, BuildResult } from '../api/client';
import { Btn, Checkbox, ErrorText, Field, Input, List, ListItem } from '../components/ui';
import { S3StorageSettings } from './S3StorageSettings';
import { AiSettings } from './AiSettings';

const stageLabels: Record<string, string> = {
  prepare: '准备发布',
  snapshot: '读取内容快照',
  render: '生成页面',
  verify: '校验发布产物',
  s3_sync: '同步 S3',
  s3_stage: '上传 S3 候选版本',
  s3_switch: '切换 S3 版本指针',
  s3_purge: '刷新 S3 版本缓存',
  receipt: '持久化本地发布回执',
  local_activation: '切换本地版本',
  hooks: '运行同步或缓存清理钩子',
  cache_commit: '保存增量缓存',
  timeout: '等待发布器超时',
  publisher: '发布器未提供具体阶段',
};

function stageLabel(stage: string | null | undefined) {
  return stage ? (stageLabels[stage] ?? '未知阶段') : '未记录阶段';
}

export function SettingsPage() {
  const [siteTitle, setSiteTitle] = useState('');
  const [siteSubtitle, setSiteSubtitle] = useState('');
  const [commentsDefault, setCommentsDefault] = useState(false);
  const [articleGalleryEnabled, setArticleGalleryEnabled] = useState(false);
  const [cdnUrl, setCdnUrl] = useState('');
  const [postsPerPage, setPostsPerPage] = useState('10');
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const [building, setBuilding] = useState(false);
  const [buildResult, setBuildResult] = useState<BuildResult | null>(null);
  const [buildError, setBuildError] = useState('');
  const [publication, setPublication] = useState<BuildHistory | null>(null);
  const { builds = [], last, active_release: release, content_pending: pending } = publication ?? {};
  const remoteBuilding = publication?.building === true;
  const historyRequest = useRef(0);
  const operation = useRef<'save' | 'build' | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    adminApi
      .getSettings()
      .then((s) => {
        if (!alive) return;
        setSiteTitle(s.site_title ?? '');
        setSiteSubtitle(s.site_subtitle ?? '');
        setCommentsDefault((s.comments_default ?? '0') === '1');
        setArticleGalleryEnabled((s.article_gallery_enabled ?? '0') === '1');
        setCdnUrl(s.cdn_url ?? '');
        setPostsPerPage(s.posts_per_page ?? '10');
        setLoaded(true);
        setLoading(false);
      })
      .catch((err) => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : '加载失败');
        setLoading(false);
      });
    void refreshPublication();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!remoteBuilding) return;
    const timer = window.setInterval(() => void refreshPublication(), 2000);
    return () => window.clearInterval(timer);
  }, [remoteBuilding]);

  async function refreshPublication() {
    const id = ++historyRequest.current;
    try {
      const data = await adminApi.listBuilds();
      if (mounted.current && id === historyRequest.current) setPublication(data);
    } catch (err) {
      if (mounted.current && id === historyRequest.current) {
        setBuildError((current) => current || (err instanceof Error ? err.message : '发布状态加载失败'));
      }
    }
  }

  async function save() {
    if (operation.current || !loaded) return;
    const count = Number(postsPerPage);
    if (!Number.isSafeInteger(count) || count < 1 || count > 100) {
      setError('每页文章数必须是 1 到 100 的整数');
      return;
    }
    const cdn = cdnUrl.trim();
    if (cdn) {
      try {
        const url = new URL(cdn);
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
          throw new Error('invalid URL');
        }
      } catch {
        setError('CDN 地址必须是 HTTP(S) URL，且不能包含账号、查询参数或片段');
        return;
      }
    }
    operation.current = 'save';
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      await adminApi.saveSettings({
        site_title: siteTitle.trim(),
        site_subtitle: siteSubtitle.trim(),
        comments_default: commentsDefault ? '1' : '0',
        article_gallery_enabled: articleGalleryEnabled ? '1' : '0',
        cdn_url: cdnUrl.trim(),
        posts_per_page: String(count),
      });
      if (mounted.current) setSaved(true);
      await refreshPublication();
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      operation.current = null;
      if (mounted.current) setSaving(false);
    }
  }

  async function build() {
    if (operation.current || remoteBuilding) return;
    operation.current = 'build';
    setBuilding(true);
    setBuildError('');
    setBuildResult(null);
    try {
      const res = await adminApi.triggerBuild();
      if (!mounted.current) return;
      setBuildResult(res);
    } catch (err) {
      if (mounted.current) setBuildError(err instanceof Error ? err.message : '构建失败');
    } finally {
      if (mounted.current) await refreshPublication();
      operation.current = null;
      if (mounted.current) setBuilding(false);
    }
  }

  return (
    <div>
      <h1 className="mb-4 text-xl font-bold">设置</h1>
      <ErrorText message={error} />

      {loading ? (
        <p className="py-10 text-center text-sm text-neutral-500">加载中…</p>
      ) : !loaded ? (
        <Btn icon={<IconRefresh size={16} />} onClick={() => window.location.reload()}>
          重新加载站点设置
        </Btn>
      ) : (
        <fieldset disabled={saving || building} className="space-y-4 rounded border border-neutral-200 bg-white p-4">
          <Field label="站点标题">
            <Input
              value={siteTitle}
              onChange={(e) => {
                setSiteTitle(e.target.value);
                setSaved(false);
              }}
            />
          </Field>
          <Field label="副标题">
            <Input
              value={siteSubtitle}
              onChange={(e) => {
                setSiteSubtitle(e.target.value);
                setSaved(false);
              }}
            />
          </Field>
          <Checkbox
            checked={commentsDefault}
            onChange={(e) => {
              setCommentsDefault(e.target.checked);
              setSaved(false);
            }}
          >
            默认允许评论（新文章默认开启，可逐篇覆盖）
          </Checkbox>
          <div>
            <Checkbox
              name="article_gallery_enabled"
              checked={articleGalleryEnabled}
              onChange={(e) => {
                setArticleGalleryEnabled(e.target.checked);
                setSaved(false);
              }}
            >
              显示文章相册
            </Checkbox>
            <p className="mt-1 text-xs text-neutral-500">默认隐藏。开启后，可在公开相册内浏览文章封面和正文图片。</p>
          </div>
          <Field label="CDN 域名（为空则使用相对路径）">
            <Input
              value={cdnUrl}
              onChange={(e) => {
                setCdnUrl(e.target.value);
                setSaved(false);
              }}
              placeholder="https://cdn.example.com"
              className="font-mono"
            />
          </Field>
          <Field label="每页文章数">
            <Input
              type="number"
              min={1}
              max={100}
              step={1}
              value={postsPerPage}
              onChange={(e) => {
                setPostsPerPage(e.target.value);
                setSaved(false);
              }}
            />
          </Field>
          <div className="flex items-center gap-2">
            <Btn
              variant="primary"
              icon={<IconDeviceFloppy size={16} />}
              onClick={() => void save()}
              disabled={saving || building}
            >
              {saving ? '保存中…' : '保存设置'}
            </Btn>
            {saved && <span className="text-sm text-green-600">已保存，更新网站后生效</span>}
          </div>
        </fieldset>
      )}

      <S3StorageSettings />
      <AiSettings />

      <div className="mt-6 rounded border border-neutral-200 bg-white p-4">
        <h2 className="mb-2 text-sm font-bold">网站发布</h2>
        <p className="mb-3 text-xs text-neutral-500">
          文章发布和撤回时会自动更新网站。修改站点设置后，可在这里更新网站并查看发布结果。
        </p>
        <div className="mb-3 space-y-1 text-sm" aria-live="polite">
          {building || remoteBuilding ? (
            <p>正在发布。刷新页面不会取消本次发布。</p>
          ) : publication?.reconciliation_pending ? (
            <p>本地发布中断，等待核对当前版本。请重试发布或按运维手册恢复。</p>
          ) : pending === true ? (
            <p>内容已保存，尚未同步到当前本地上线版本。</p>
          ) : pending === false ? (
            <p>当前静态站内容已在本地上线。</p>
          ) : publication ? (
            <p>{release ? '有本地上线版本，但无法核对其内容。' : '未检测到可识别的本地上线版本。'}</p>
          ) : (
            <p>尚未取得发布状态。</p>
          )}
          {release && (
            <p className="text-xs text-neutral-500">
              本地版本：<code>{release.release}</code>
              {release.activated_at && <> · {new Date(release.activated_at).toLocaleString('zh-CN')}</>}
              {release.content_version && (
                <>
                  {' '}
                  · 内容指纹 <code>{release.content_version.slice(0, 12)}</code>
                </>
              )}
              {release.s3 === 'sync_completed' && <> · 该版本的内置 S3 同步已完成，未验证 CDN。</>}
              {release.s3 === 'staged' && <> · S3 候选已上传，未确认版本指针切换。</>}
              {release.s3 === 'pointer_purge_pending' && <> · S3 指针已更新，缓存清理尚未确认。</>}
              {release.s3 === 'pointer_updated' && <> · S3 版本指针已更新，未验证 CDN。</>}
            </p>
          )}
          {last && !last.ok && (
            <div className="text-red-600">
              <p>最近一次发布失败：{stageLabel(last.failure_stage)}。</p>
              {[
                's3_sync',
                's3_switch',
                's3_purge',
                'local_activation',
                'hooks',
                'cache_commit',
                'receipt',
                'timeout',
              ].includes(last.failure_stage ?? '') && (
                <p>如果配置了远端同步，远端内容可能已变更，不能从本地发布状态判断。</p>
              )}
            </div>
          )}
        </div>
        <Btn
          variant="primary"
          icon={<IconRefresh size={16} />}
          onClick={() => void build()}
          disabled={building || remoteBuilding || saving}
        >
          {building || remoteBuilding ? '发布中…' : last && !last.ok ? '重试网站发布' : '更新网站'}
        </Btn>
        <ErrorText message={buildError} />
        {buildResult && (
          <div className="mt-3 rounded border border-neutral-200 bg-neutral-50 p-3 text-sm">
            <div className="flex flex-wrap gap-4">
              <span>
                结果：
                <b className={buildResult.ok ? 'text-green-600' : 'text-red-600'}>{buildResult.ok ? '成功' : '失败'}</b>
              </span>
              <span>耗时：{(buildResult.duration_ms / 1000).toFixed(1)}s</span>
              <span>页面：{buildResult.pages}</span>
              <span>警告：{buildResult.warnings}</span>
              {buildResult.rendered != null && <span>更新文件：{buildResult.rendered}</span>}
              {buildResult.reused != null && <span>复用文件：{buildResult.reused}</span>}
              {buildResult.removed != null && buildResult.removed > 0 && <span>移除文件：{buildResult.removed}</span>}
            </div>
            {buildResult.log && (
              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-neutral-900 p-3 font-mono text-xs text-neutral-100">
                {buildResult.log}
              </pre>
            )}
          </div>
        )}

        {builds.length > 0 && (
          <div className="mt-4">
            <h3 className="mb-1 text-xs font-medium text-neutral-500">发布记录</h3>
            <List className="text-xs">
              {builds.slice(0, 10).map((b, i) => (
                <ListItem compact key={b.id ?? i} className="flex flex-wrap gap-x-3 gap-y-1">
                  <span
                    role="img"
                    aria-label={b.ok ? '发布成功' : '发布失败'}
                    className={b.ok ? 'text-green-600' : 'text-red-600'}
                  >
                    {b.ok ? <IconCheck size={16} aria-hidden="true" /> : <IconX size={16} aria-hidden="true" />}
                  </span>
                  <span className="text-neutral-500">{new Date(b.started_at).toLocaleString('zh-CN')}</span>
                  <span>{(b.duration_ms / 1000).toFixed(1)}s</span>
                  {!b.ok && <span>{stageLabel(b.failure_stage)}</span>}
                  <span>{b.pages ?? '—'} 页</span>
                  <span>{b.warnings ?? '—'} 警告</span>
                  {b.rendered != null && <span>更新 {b.rendered} 文件</span>}
                  {b.reused != null && <span>复用 {b.reused} 文件</span>}
                </ListItem>
              ))}
            </List>
          </div>
        )}
      </div>
    </div>
  );
}
