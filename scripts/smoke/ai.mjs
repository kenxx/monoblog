/** 真正穿过认证 API、私有配置、预编译 worker、AI SDK 和本地工具的验证。 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';

function streaming(response, delta, finish = 'stop') {
  response.setHeader('Content-Type', 'text/event-stream');
  const part = (value, reason) => JSON.stringify({ id: 'smoke-completion', object: 'chat.completion.chunk',
    created: 0, model: 'smoke-model', choices: [{ index: 0, delta: value, finish_reason: reason }] });
  response.write(`data: ${part({ role: 'assistant', ...delta }, null)}\n\n`);
  response.write(`data: ${part({}, finish)}\n\n`);
  response.end('data: [DONE]\n\n');
}

export async function validateAi(api, origin, cookie) {
  const captured = [];
  const provider = createServer(async (request, response) => {
    try {
      if (request.url.startsWith('/search')) {
        captured.push({ search: request.url });
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify({ results: [{ title: '写作资料', url: 'https://example.com/writing', content: '参考资料' }] }));
        return;
      }
      assert.equal(request.url, '/v1/chat/completions');
      assert.equal(request.headers.authorization, 'Bearer ai-smoke-private-key');
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      captured.push(body);
      if (body.stream) {
        if (body.messages.some((message) => message.role === 'tool')) {
          streaming(response, { content: '查到资料，建议先说明背景。' });
        } else {
          streaming(response, { tool_calls: [{ index: 0, id: 'search-call', type: 'function',
            function: { name: 'web_search', arguments: '{"query":"写作资料"}' } }] }, 'tool_calls');
        }
        return;
      }
      const prompt = body.messages.find((message) => message.role === 'user').content;
      let text;
      if (prompt.includes('润色文章标题')) text = '{"text":"更清楚的标题"}';
      else if (prompt.includes('slug')) text = '{"text":"clear-writing-title"}';
      else if (prompt.includes('文章摘要')) text = '{"text":"根据正文整理的摘要。"}';
      else if (prompt.includes('最合适的分类')) text = '{"category":"技术"}';
      else if (prompt.includes('不重复的简短标签')) text = '{"tags":["Rust","写作","博客"]}';
      else text = '# 原有标题\n\n润色后的正文。';
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ id: 'smoke-completion', object: 'chat.completion', created: 0, model: 'smoke-model',
        choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } }));
    } catch { response.statusCode = 500; response.end('mock provider failed'); }
  });
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  const providerOrigin = `http://127.0.0.1:${provider.address().port}`;
  try {
    const unauthenticated = await fetch(`${origin}/api/admin/ai/settings`);
    assert.equal(unauthenticated.status, 401);
    assert.equal((await api('admin/ai/settings')).enabled, false);
    const input = { enabled: true, provider: 'openai_compatible', base_url: `${providerOrigin}/v1`,
      model: 'smoke-model', temperature: 0.7, max_output_tokens: 4096, searxng_url: `${providerOrigin}/search`,
      api_key: 'ai-smoke-private-key', clear_api_key: false };
    const config = await api('admin/ai/settings', { method: 'PUT', body: input });
    assert.equal(config.api_key_set, true);
    assert.ok(!JSON.stringify(config).includes(input.api_key));
    assert.ok(!JSON.stringify(await api('admin/settings')).includes(input.api_key));
    const before = await api('admin/posts');
    const context = { title: '当前写作标题', content_md: '# 原有标题\n\n待润色的正文。', summary: '', category: '技术', tags: ['Rust'] };
    for (const action of ['title', 'slug', 'category', 'tags', 'summary', 'polish']) {
      const result = await api('admin/ai/generate', { method: 'POST', body: { action, context, tag_count: 3 } });
      assert.equal(result.action, action);
      if (action === 'tags') assert.deepEqual(result.tags, ['Rust', '写作', '博客']);
      else if (action === 'slug') assert.equal(result.text, 'clear-writing-title');
      else assert.ok((result.text ?? result.category).length > 0);
    }
    assert.deepEqual(await api('admin/posts'), before, 'AI suggestions must not create/save/publish content');
    const messages = [{ id: 'smoke-user', role: 'user', parts: [{ type: 'text', text: '搜索资料，建议怎样写开头。' }] }];
    async function chat(history, title) {
      const response = await fetch(`${origin}/api/admin/ai/chat`, { method: 'POST',
        headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ context: { ...context, title }, messages: history }), signal: AbortSignal.timeout(15000) });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('x-vercel-ai-ui-message-stream'), 'v1');
      const text = await response.text();
      assert.ok(text.includes('查到资料，建议先说明背景。'), text);
      assert.ok(text.includes('[DONE]') && !text.includes(input.api_key));
      return text;
    }
    const text = await chat(messages, '最新写作标题');
    assert.ok(text.includes('web_search'));
    assert.ok(captured.some((request) => request.search?.includes('format=json')));
    assert.ok(captured.some((request) => JSON.stringify(request.messages ?? []).includes('最新写作标题')));
    await chat([...messages, { id: 'smoke-assistant', role: 'assistant', parts: [
      { type: 'step-start' }, { type: 'tool-web_search', toolCallId: 'search-call', state: 'output-available',
        input: { query: '写作资料' }, output: { results: [] } }, { type: 'text', text: '查到资料，建议先说明背景。' },
    ] }, { id: 'smoke-followup', role: 'user', parts: [{ type: 'text', text: '继续说明。' }] }], '再次更新标题');
    assert.ok(captured.some((request) => JSON.stringify(request.messages ?? []).includes('再次更新标题')));
    const settings = await api('admin/ai/settings');
    assert.ok(!JSON.stringify(settings).includes(input.api_key));
  } finally {
    provider.closeAllConnections();
    await new Promise((resolve) => provider.close(resolve));
  }
}
