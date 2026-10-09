import { AssistantChatTransport } from '@assistant-ui/ai-sdk';
import type { AiContext } from '../../api/ai';
import { requestResponse } from '../../api/request';

/** The private writing endpoint accepts only trusted context and display history. */
export function createArticleChatTransport(getContext: () => AiContext) {
  return new AssistantChatTransport({
    api: '/api/admin/ai/chat',
    credentials: 'include',
    prepareSendMessagesRequest: ({ messages, trigger }) => {
      const history = [...messages];
      // Regeneration may include the answer being replaced; end at its user turn.
      if (trigger === 'regenerate-message') {
        while (history.at(-1)?.role === 'assistant') history.pop();
      }
      return { body: { messages: history, context: getContext() } };
    },
    // Keep streaming requests on the same authentication/error path as admin JSON APIs.
    fetch: (_input, init) => requestResponse('/admin/ai/chat', init),
  });
}
