// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initComments, normalizeComments } from './comments';

describe('normalizeComments', () => {
  it('直接数组', () => {
    const out = normalizeComments([
      { id: 1, author_name: '阿明', content: '写得好', created_at: '2026-10-01T10:00:00Z' },
    ]);
    expect(out).toEqual([
      { id: 1, authorName: '阿明', content: '写得好', createdAt: '2026-10-01T10:00:00Z' },
    ]);
  });
  it('{comments:[...]} 包裹与驼峰字段', () => {
    const out = normalizeComments({
      comments: [{ id: 'a', authorName: 'B', body: 'hi', createdAt: '' }],
    });
    expect(out).toEqual([{ id: 'a', authorName: 'B', content: 'hi', createdAt: '' }]);
  });
  it('非法形状返回空数组', () => {
    expect(normalizeComments(null)).toEqual([]);
    expect(normalizeComments({})).toEqual([]);
    expect(normalizeComments('oops')).toEqual([]);
  });
  it('缺作者或内容跳过', () => {
    expect(normalizeComments([{ id: 1, content: 'x' }])).toEqual([]);
  });
});

describe('评论岛启动', () => {
  beforeEach(() => {
    document.body.innerHTML =
      '<section data-comments data-slug="hello" data-api-base="/api"></section>';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('加载评论列表并渲染（含 XSS 转义：按纯文本处理）', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [
        { id: 1, author_name: '<img src=x>', content: '<b>加粗</b>', created_at: '' },
      ],
    });
    vi.stubGlobal('fetch', fetchMock);
    initComments(document);
    await vi.waitFor(() => {
      expect(document.querySelector('.comments-author')).not.toBeNull();
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/api/public/posts/hello/comments');
    // 纯文本渲染：标签不应被解析为元素
    expect(document.querySelector('.comments-author')?.textContent).toBe('<img src=x>');
    expect(document.querySelectorAll('.comments-content b')).toHaveLength(0);
    // 表单存在
    expect(document.querySelector('form.comments-form')).not.toBeNull();
  });

  it('服务端 404 时整个评论区不上屏', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) }),
    );
    initComments(document);
    await vi.waitFor(() => {
      expect(document.querySelector('[data-comments]')).toBeNull();
    });
  });

  it('重复初始化不会重复表单或发起重复加载', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => [] });
    vi.stubGlobal('fetch', fetchMock);
    initComments(document);
    initComments(document);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(document.querySelectorAll('form.comments-form')).toHaveLength(1);
  });

  it('阻止重复提交，保留提交期间新输入的评论', async () => {
    let finish!: (response: { ok: boolean; status: number }) => void;
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => [] })
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    vi.stubGlobal('fetch', fetchMock);
    initComments(document);
    const name = document.querySelector<HTMLInputElement>('input[name="author_name"]')!;
    const content = document.querySelector<HTMLTextAreaElement>('textarea[name="content"]')!;
    name.value = '阿明';
    content.value = '第一条';
    const submit = () => document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    submit();
    submit();
    expect(fetchMock).toHaveBeenCalledTimes(2); // 一次加载，一次提交
    content.value = '第二条';
    finish({ ok: true, status: 201 });
    await vi.waitFor(() => expect(document.querySelector('[data-comments-status]')?.textContent).toBe('已提交，审核后展示'));
    expect(content.value).toBe('第二条');
  });

  it('无效邮箱不会发送评论', () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => [] });
    vi.stubGlobal('fetch', fetchMock);
    initComments(document);
    document.querySelector<HTMLInputElement>('input[name="author_name"]')!.value = '阿明';
    document.querySelector<HTMLTextAreaElement>('textarea[name="content"]')!.value = '评论';
    document.querySelector<HTMLInputElement>('input[name="author_email"]')!.value = 'not-an-email';
    document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('提交成功提示“已提交，审核后展示”并清空内容', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => [] })
      .mockResolvedValueOnce({ ok: true, status: 201, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchMock);
    initComments(document);
    await vi.waitFor(() => {
      expect(document.querySelector('form.comments-form')).not.toBeNull();
    });
    const name = document.querySelector<HTMLInputElement>('input[name="author_name"]')!;
    const content = document.querySelector<HTMLTextAreaElement>('textarea[name="content"]')!;
    name.value = '阿明';
    content.value = '说得好';
    document.querySelector('form.comments-form')!.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() => {
      expect(document.querySelector('[data-comments-status]')?.textContent).toBe(
        '已提交，审核后展示',
      );
    });
    expect(content.value).toBe('');
    expect(fetchMock.mock.calls[1][1].body).toContain('"author_name":"阿明"');
  });
});
