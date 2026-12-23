import type { ArticleRecovery } from '../lib/article-recovery';
import { Btn, ErrorText } from './ui';

interface Props {
  copies: ArticleRecovery[];
  error: string;
  restore: (copy: ArticleRecovery) => void;
  discard: (copy: ArticleRecovery) => void;
  base: string | null;
  dirty: boolean;
  disabled: boolean;
}

export function ArticleRecoveryPanel({ copies, error, restore, discard, base, dirty, disabled }: Props) {
  return (
    <>
      <ErrorText message={error} />
      {copies.length > 0 && (
        <section aria-label="本地草稿恢复" className="space-y-2 rounded-md border p-3 text-sm">
          <h2 className="font-medium">此浏览器有未提交的草稿副本</h2>
          <p>恢复只会载入编辑器，不会保存或发布。{dirty && '请先保存当前修改，再恢复其他副本。'}</p>
          <ul className="space-y-2">
            {copies.map((copy) => {
              const stale = copy.base !== base;
              return (
                <li key={copy.key} className="flex flex-wrap items-center gap-2">
                  <span className="max-w-full truncate">{copy.form.title || '未命名文章'}</span>
                  <time dateTime={new Date(copy.savedAt).toISOString()}>{new Date(copy.savedAt).toLocaleString()}</time>
                  {stale && <span className="text-amber-700">服务器版本已变，请核对后再保存</span>}
                  <Btn size="sm" disabled={disabled || dirty} onClick={() => restore(copy)}>
                    {stale ? '恢复旧副本到编辑器' : '恢复到编辑器'}
                  </Btn>
                  <Btn
                    size="sm"
                    variant="danger"
                    disabled={disabled}
                    onClick={() => {
                      if (window.confirm('确定丢弃这份本地恢复副本？这不会删除服务器上的文章。')) discard(copy);
                    }}
                  >
                    丢弃本地副本
                  </Btn>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
