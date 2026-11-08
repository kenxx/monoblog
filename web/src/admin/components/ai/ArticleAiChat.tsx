import { lazy, Suspense, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconChevronDown, IconMessageChatbot } from '@tabler/icons-react';
import type { ArticleAiOptions } from '../../lib/useArticleAi';
import { Btn, IconButton } from '../ui';
import './ai-chat-widget.css';

const AiWritingChat = lazy(() => import('./AiWritingChat'));

/** The writing companion stays mounted when minimized without taking over the editor. */
export function ArticleAiChat(props: ArticleAiOptions & { onOpenChange?: (open: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const chatId = useId();
  const titleId = useId();
  const launcher = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);

  function collapse() {
    if (panel.current?.contains(document.activeElement)) launcher.current?.focus();
    setOpen(false);
    props.onOpenChange?.(false);
  }

  return createPortal(
    <div className="article-ai-widget">
      <Btn
        ref={launcher}
        icon={<IconMessageChatbot size={20} />}
        aria-label={open ? '收起 AI 写作聊天' : '展开 AI 写作聊天'}
        aria-expanded={open}
        aria-controls={chatId}
        className="article-ai-launcher rounded-full px-4 shadow-lg"
        onClick={() => {
          if (open) collapse();
          else {
            setLoaded(true);
            setOpen(true);
            props.onOpenChange?.(true);
          }
        }}
      >
        {open ? '收起聊天' : 'AI 聊天'}
      </Btn>
      {loaded && (
        <section
          ref={panel}
          id={chatId}
          role="region"
          aria-labelledby={titleId}
          hidden={!open}
          inert={!open}
          className="article-ai-panel overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-xl"
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-neutral-200 px-3 py-2">
            <h2 id={titleId} className="flex items-center gap-2 text-sm font-semibold">
              <IconMessageChatbot size={18} aria-hidden="true" />
              AI 写作聊天
            </h2>
            <IconButton
              label="收起 AI 写作聊天"
              size="sm"
              variant="ghost"
              icon={<IconChevronDown size={18} />}
              onClick={collapse}
            />
          </div>
          <Suspense
            fallback={
              <p role="status" className="p-3 text-sm text-neutral-500">
                加载 AI 聊天…
              </p>
            }
          >
            <AiWritingChat {...props} open={open} />
          </Suspense>
        </section>
      )}
    </div>,
    document.body,
  );
}
