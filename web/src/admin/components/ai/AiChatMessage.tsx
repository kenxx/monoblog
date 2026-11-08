import { ActionBarPrimitive, AuiIf, ErrorPrimitive, MessagePrimitive } from '@assistant-ui/react';
import { IconCopy, IconRefresh } from '@tabler/icons-react';
import { Btn } from '../ui';

export function AiChatMessage({ role }: { role: 'user' | 'assistant' | 'system' }) {
  return (
    <MessagePrimitive.Root
      className={`rounded-lg px-3 py-2 text-sm ${role === 'user' ? 'ml-6 bg-neutral-100' : 'mr-3 bg-neutral-50'}`}
    >
      <p className="mb-1 text-xs font-medium text-neutral-500">
        {role === 'user' ? '你' : role === 'assistant' ? 'AI' : '提示'}
      </p>
      <div className="whitespace-pre-wrap break-words">
        <MessagePrimitive.Parts />
      </div>
      <MessagePrimitive.Error>
        <ErrorPrimitive.Root className="mt-2 text-sm text-red-600">
          <ErrorPrimitive.Message />
        </ErrorPrimitive.Root>
      </MessagePrimitive.Error>
      <ActionBarPrimitive.Root hideWhenRunning className="mt-2 flex gap-2">
        <ActionBarPrimitive.Copy asChild>
          <Btn variant="ghost" size="sm" icon={<IconCopy size={14} />}>
            复制回复
          </Btn>
        </ActionBarPrimitive.Copy>
        <AuiIf condition={(state) => state.message.role === 'assistant'}>
          <ActionBarPrimitive.Reload asChild>
            <Btn variant="ghost" size="sm" icon={<IconRefresh size={14} />}>
              重新回复
            </Btn>
          </ActionBarPrimitive.Reload>
        </AuiIf>
      </ActionBarPrimitive.Root>
    </MessagePrimitive.Root>
  );
}
