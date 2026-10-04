/**
 * 站点设置 + 一键发布。
 * 设置项（settings 表键）：site_title、site_subtitle、comments_default、
 * cdn_url、posts_per_page。保存即生效，无需重启。
 */
import { useEffect, useState } from 'react';
import { adminApi } from '../api/client';
import type { BuildRecord, BuildResult } from '../api/client';
import { Btn, ErrorText, Field, inputCls } from '../components/ui';

export function SettingsPage() {
  const [siteTitle, setSiteTitle] = useState('');
  const [siteSubtitle, setSiteSubtitle] = useState('');
  const [commentsDefault, setCommentsDefault] = useState(false);
  const [cdnUrl, setCdnUrl] = useState('');
  const [postsPerPage, setPostsPerPage] = useState('10');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const [building, setBuilding] = useState(false);
  const [buildResult, setBuildResult] = useState<BuildResult | null>(null);
  const [buildError, setBuildError] = useState('');
  const [builds, setBuilds] = useState<BuildRecord[]>([]);

  useEffect(() => {
    let alive = true;
    Promise.all([adminApi.getSettings(), adminApi.listBuilds()])
      .then(([s, b]) => {
        if (!alive) return;
        setSiteTitle(s.site_title ?? '');
        setSiteSubtitle(s.site_subtitle ?? '');
        setCommentsDefault((s.comments_default ?? '0') === '1');
        setCdnUrl(s.cdn_url ?? '');
        setPostsPerPage(s.posts_per_page ?? '10');
        setBuilds(b.builds);
        setLoading(false);
      })
      .catch((err) => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : '加载失败');
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  async function save() {
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      await adminApi.saveSettings({
        site_title: siteTitle.trim(),
        site_subtitle: siteSubtitle.trim(),
        comments_default: commentsDefault ? '1' : '0',
        cdn_url: cdnUrl.trim(),
        posts_per_page: String(Math.max(1, Number(postsPerPage) || 10)),
      });
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  async function build() {
    setBuilding(true);
    setBuildError('');
    setBuildResult(null);
    try {
      const res = await adminApi.triggerBuild();
      setBuildResult(res);
      const b = await adminApi.listBuilds();
      setBuilds(b.builds);
    } catch (err) {
      setBuildError(err instanceof Error ? err.message : '构建失败');
    } finally {
      setBuilding(false);
    }
  }

  if (loading) return <p className="py-10 text-center text-sm text-neutral-500">加载中…</p>;

  return (
    <div className="max-w-2xl">
      <h1 className="mb-4 text-xl font-bold">设置</h1>
      <ErrorText message={error} />

      <div className="space-y-4 rounded border border-neutral-200 bg-white p-4">
        <Field label="站点标题">
          <input value={siteTitle} onChange={(e) => setSiteTitle(e.target.value)} className={inputCls} />
        </Field>
        <Field label="副标题">
          <input value={siteSubtitle} onChange={(e) => setSiteSubtitle(e.target.value)} className={inputCls} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={commentsDefault}
            onChange={(e) => setCommentsDefault(e.target.checked)}
          />
          默认允许评论（新文章默认开启，可逐篇覆盖）
        </label>
        <Field label="CDN 域名（为空则使用相对路径）">
          <input
            value={cdnUrl}
            onChange={(e) => setCdnUrl(e.target.value)}
            placeholder="https://cdn.example.com"
            className={`${inputCls} font-mono`}
          />
        </Field>
        <Field label="每页文章数">
          <input
            type="number"
            min={1}
            value={postsPerPage}
            onChange={(e) => setPostsPerPage(e.target.value)}
            className={inputCls}
          />
        </Field>
        <div className="flex items-center gap-2">
          <Btn variant="primary" onClick={() => void save()} disabled={saving}>
            {saving ? '保存中…' : '保存设置'}
          </Btn>
          {saved && <span className="text-sm text-green-600">已保存，即时生效</span>}
        </div>
      </div>

      <div className="mt-6 rounded border border-neutral-200 bg-white p-4">
        <h2 className="mb-2 text-sm font-bold">一键发布</h2>
        <p className="mb-3 text-xs text-neutral-500">
          触发静态构建（构建 → 同步 → 刷 CDN），结果与日志会显示在这里。
        </p>
        <Btn variant="primary" onClick={() => void build()} disabled={building}>
          {building ? '构建中…' : '🚀 一键发布'}
        </Btn>
        <ErrorText message={buildError} />
        {buildResult && (
          <div className="mt-3 rounded border border-neutral-200 bg-neutral-50 p-3 text-sm">
            <div className="flex flex-wrap gap-4">
              <span>
                结果：
                <b className={buildResult.ok ? 'text-green-600' : 'text-red-600'}>
                  {buildResult.ok ? '成功' : '失败'}
                </b>
              </span>
              <span>耗时：{(buildResult.duration_ms / 1000).toFixed(1)}s</span>
              <span>页面：{buildResult.pages}</span>
              <span>警告：{buildResult.warnings}</span>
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
            <h3 className="mb-1 text-xs font-medium text-neutral-500">构建历史</h3>
            <ul className="divide-y divide-neutral-100 text-xs">
              {builds.slice(0, 10).map((b, i) => (
                <li key={b.id ?? i} className="flex flex-wrap gap-3 py-1.5">
                  <span className={b.ok ? 'text-green-600' : 'text-red-600'}>
                    {b.ok ? '✓' : '✗'}
                  </span>
                  <span className="text-neutral-500">
                    {new Date(b.started_at).toLocaleString('zh-CN')}
                  </span>
                  <span>{(b.duration_ms / 1000).toFixed(1)}s</span>
                  <span>{b.pages ?? '—'} 页</span>
                  <span>{b.warnings ?? '—'} 警告</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
