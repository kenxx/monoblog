import { Link } from 'react-router';
import { IconSparkles } from '@tabler/icons-react';
import type { AiAction } from '../../api/ai';
import { articleAiSuggestion } from '../../lib/article-ai';
import type { ArticleAiController } from '../../lib/useArticleAi';
import { Dialog } from '../Dialog';
import { Btn, ErrorText, Field, IconButton, Input, Textarea, buttonClassName } from '../ui';

const ACTION_LABELS: Record<AiAction, string> = {
  title: '润色标题',
  slug: '生成 slug',
  category: '自动分类',
  tags: '自动标签',
  summary: '自动摘要',
  polish: '润色正文',
};

/** Fields use compact actions; body polishing follows the editor toolbar's icon sizing. */
export function ArticleAiAction({
  action,
  onAction,
  disabled,
}: {
  action: AiAction;
  onAction: (action: AiAction) => void;
  disabled: boolean;
}) {
  const label = `AI ${ACTION_LABELS[action]}`;
  const body = action === 'polish';
  return (
    <IconButton
      size={body ? 'default' : 'sm'}
      variant="ghost"
      className={body ? 'h-8 w-8 rounded' : ''}
      icon={<IconSparkles size={body ? 18 : 16} stroke={body ? 1.7 : 2} />}
      label={label}
      aria-haspopup="dialog"
      disabled={disabled}
      onClick={() => onAction(action)}
    />
  );
}

/** One proposal dialog serves every article field and the body editor. */
export function ArticleAiTools({ ai, disabled }: { ai: ArticleAiController; disabled: boolean }) {
  return (
    ai.action && (
      <Dialog title={`AI ${ACTION_LABELS[ai.action]}`} onClose={ai.close}>
        <div className="space-y-4">
          <p className="text-sm text-neutral-600">根据当前文章生成建议，检查后应用到草稿。</p>
          {ai.action === 'tags' && (
            <Field label="标签数量" hint="选择 1–10 个标签。">
              <Input
                type="number"
                min={1}
                max={10}
                step={1}
                value={ai.tagCount}
                disabled={ai.pending}
                onChange={(event) => ai.setTagCount(event.target.value)}
              />
            </Field>
          )}
          {ai.pending && (
            <p role="status" className="text-sm text-neutral-600">
              正在生成建议…
            </p>
          )}
          <ErrorText message={ai.error} />
          {ai.unconfigured && (
            <Link to="/settings" className={buttonClassName('secondary', 'sm')}>
              前往系统设置
            </Link>
          )}
          {ai.proposal && (
            <Field label="AI 建议">
              <Textarea
                readOnly
                value={articleAiSuggestion(ai.proposal.result)}
                rows={ai.action === 'polish' ? 12 : 5}
              />
            </Field>
          )}
          {ai.stale && (
            <p role="status" className="text-sm text-amber-700">
              文章已有修改，请重新生成建议。
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {ai.pending ? (
              <Btn onClick={ai.cancel}>停止生成</Btn>
            ) : (
              <Btn disabled={disabled} onClick={() => void ai.generate()}>
                {ai.proposal ? '重新生成' : '生成建议'}
              </Btn>
            )}
            <Btn onClick={ai.close}>取消</Btn>
            {ai.proposal && (
              <Btn variant="primary" disabled={disabled || ai.pending || ai.stale} onClick={ai.apply}>
                应用到草稿
              </Btn>
            )}
          </div>
        </div>
      </Dialog>
    )
  );
}
