/**
 * 站点设置 + 一键发布。
 * 设置项（settings 表键）：site_title、site_subtitle、comments_default、
 * cdn_url、posts_per_page、article_gallery_enabled。
 * 保存到数据库后，静态页面需更新网站才生效。
 */
import { useEffect, useRef, useState } from 'react';
import { IconCheck, IconDeviceFloppy, IconRefresh, IconX } from '@tabler/icons-react';
import { adminApi } from '../api/client';
import type { BuildRecord, BuildResult } from '../api/client';
import { Btn, Checkbox, ErrorText, Field, Input, List, ListItem } from '../components/ui';
import { S3StorageSettings } from './S3StorageSettings';
import { AiSettings } from './AiSettings';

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
  const [builds, setBuilds] = useState<BuildRecord[]>([]);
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
    adminApi
      .listBuilds()
      .then((b) => {
        if (alive) setBuilds(b.builds);
      })
      .catch((err) => {
        if (alive) setBuildError(err instanceof Error ? err.message : '构建历史加载失败');
      });
    return () => {
      alive = false;
    };
  }, []);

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
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      operation.current = null;
      if (mounted.current) setSaving(false);
    }
  }

  async function build() {
    if (operation.current) return;
    operation.current = 'build';
    setBuilding(true);
    setBuildError('');
    setBuildResult(null);
    try {
      const res = await adminApi.triggerBuild();
      if (!mounted.current) return;
      setBuildResult(res);
      const b = await adminApi.listBuilds();
      if (mounted.current) setBuilds(b.builds);
    } catch (err) {
      if (mounted.current) setBuildError(err instanceof Error ? err.message : '构建失败');
    } finally {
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
        <Btn
          variant="primary"
          icon={<IconRefresh size={16} />}
          onClick={() => void build()}
          disabled={building || saving}
        >
          {building ? '发布中…' : '更新网站'}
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
