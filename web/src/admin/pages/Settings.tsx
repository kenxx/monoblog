/** 站点设置页占位。settings 读写 API 与构建触发是第 2 步的事。 */
export function SettingsPage() {
  return (
    <div>
      <h1 className="mb-4 text-xl font-bold">设置</h1>
      <div className="rounded border border-dashed border-neutral-300 bg-white p-6 text-sm text-neutral-500">
        站点标题、副标题、默认评论开关、CDN 域名、每页文章数等设置项，
        等第 2 步接上 settings API 后在这里做成表单。
      </div>
    </div>
  );
}
