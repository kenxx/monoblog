import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useChatRuntime } from '@assistant-ui/ai-sdk';
import { AssistantRuntimeProvider, AuiIf, ComposerPrimitive, ThreadPrimitive } from '@assistant-ui/react';
import { IconArrowDown, IconPlayerStop, IconSend } from '@tabler/icons-react';
import { aiApi } from '../../api/ai';
import { articleAiContext } from '../../lib/article-ai';
import type { ArticleAiOptions } from '../../lib/useArticleAi';
import { Btn, ErrorText, Textarea, buttonClassName } from '../ui';
import { AiChatMessage } from './AiChatMessage';
import { createArticleChatTransport } from './article-chat-transport';

type Props = ArticleAiOptions & { open: boolean };

export default function AiWritingChat(props: Props) {
  const latest = useRef(props);
  latest.current = props;
  const [error, setError] = useState('');
  const [configuration, setConfiguration] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [checkVersion, setCheckVersion] = useState(0);
  const mounted = useRef(true);
  const [transport] = useState(() =>
    createArticleChatTransport(() => {
      const current = latest.current;
      return articleAiContext(current.form, current.categories, current.allTags);
    }),
  );
  const runtime = useChatRuntime({
    transport,
    onError: (failure) => {
      if (mounted.current) setError(failure.message || 'AI 聊天失败，请重试。');
    },
  });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      runtime.thread.cancelRun();
    };
  }, [runtime]);
  useEffect(() => {
    if (!props.open) return;
    let alive = true;
    setConfiguration('loading');
    setError('');
    void aiApi
      .getSettings()
      .then((settings) => {
        if (alive) setConfiguration(settings.enabled && settings.model.trim() ? 'ready' : 'missing');
      })
      .catch((failure: unknown) => {
        if (alive) {
          setConfiguration('error');
          setError(failure instanceof Error ? failure.message : 'AI 设置读取失败，请重试。');
        }
      });
    return () => {
      alive = false;
    };
  }, [props.open, checkVersion]);

  const disabled = props.disabled || configuration !== 'ready';
  return (
    <div className="flex min-h-0 flex-1 flex-col p-3">
      <div className="article-ai-status shrink-0">
        <p className="article-ai-context-caption mb-3 text-xs text-neutral-500">
          结合当前文章一起讨论，回复可复制到正文。
        </p>
        {configuration === 'loading' && (
          <p role="status" className="mb-3 text-sm text-neutral-500">
            正在读取 AI 设置…
          </p>
        )}
        {configuration === 'missing' && (
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm text-neutral-600">
            <span>请先配置并启用 AI 模型。</span>
            <Link to="/settings" className={buttonClassName('secondary', 'sm')}>
              前往系统设置
            </Link>
          </div>
        )}
        <ErrorText message={error} />
        {configuration === 'error' && (
          <Btn size="sm" className="mt-2" onClick={() => setCheckVersion((value) => value + 1)}>
            重试读取设置
          </Btn>
        )}
      </div>
      <AssistantRuntimeProvider runtime={runtime}>
        <ThreadPrimitive.Root className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="relative min-h-0 flex-1">
            <ThreadPrimitive.Viewport
              className="article-ai-messages h-full min-h-0 space-y-3 overflow-y-auto py-3"
              aria-label="AI 聊天消息"
            >
              <AuiIf condition={(state) => state.thread.isEmpty}>
                <p className="article-ai-empty-message py-8 text-center text-sm text-neutral-500">
                  可以讨论结构、补充论据，或一起打磨这一篇文章。
                </p>
              </AuiIf>
              <ThreadPrimitive.Messages>
                {({ message }) => <AiChatMessage role={message.role} />}
              </ThreadPrimitive.Messages>
            </ThreadPrimitive.Viewport>
            <AuiIf condition={(state) => !state.thread.isEmpty}>
              <ThreadPrimitive.ScrollToBottom asChild>
                <Btn
                  size="sm"
                  icon={<IconArrowDown size={16} />}
                  className="absolute bottom-1 right-1 shadow-sm disabled:hidden"
                >
                  查看最新消息
                </Btn>
              </ThreadPrimitive.ScrollToBottom>
            </AuiIf>
          </div>
          <ComposerPrimitive.Root className="shrink-0 space-y-2" onSubmit={() => setError('')}>
            <ComposerPrimitive.Input
              asChild
              cancelOnEscape={false}
              unstable_focusOnRunStart={false}
              unstable_focusOnScrollToBottom={false}
              unstable_focusOnThreadSwitched={false}
            >
              <Textarea
                aria-label="向 AI 提问"
                placeholder="聊聊这篇文章…"
                className="article-ai-composer-input"
                rows={3}
                disabled={disabled}
              />
            </ComposerPrimitive.Input>
            <div className="flex justify-end gap-2">
              <AuiIf condition={(state) => state.thread.isRunning}>
                <ComposerPrimitive.Cancel asChild>
                  <Btn icon={<IconPlayerStop size={16} />}>停止回复</Btn>
                </ComposerPrimitive.Cancel>
              </AuiIf>
              <AuiIf condition={(state) => !state.thread.isRunning}>
                <ComposerPrimitive.Send asChild>
                  <Btn variant="primary" disabled={disabled} icon={<IconSend size={16} />}>
                    发送
                  </Btn>
                </ComposerPrimitive.Send>
              </AuiIf>
            </div>
          </ComposerPrimitive.Root>
        </ThreadPrimitive.Root>
      </AssistantRuntimeProvider>
    </div>
  );
}
