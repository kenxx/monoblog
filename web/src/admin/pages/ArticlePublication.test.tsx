// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { PostDto, PostInput } from '../api/client';
import { click, createPost, loadPost, mocks, post, render, title } from './article-edit-test-support';

describe('文章发布、撤回与删除', () => {
  it('已发布文章保存草稿时明确撤回，发布历史保留后 slug 只读', async () => {
    const published = { ...post, status: 'published' as const, published_at: '2026-10-01T00:00:00Z' };
    loadPost(published);
    mocks.unpublishPost.mockResolvedValue({ ...published, status: 'draft' });
    await render();
    expect(document.querySelector<HTMLInputElement>('[placeholder="my-first-post"]')!.readOnly).toBe(true);
    await click('保存并撤回为草稿');
    expect(mocks.unpublishPost).toHaveBeenCalledWith(9, expect.any(Number));
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('已从网站撤回');
    expect(document.body.textContent).toContain('草稿');
    expect(document.querySelector<HTMLInputElement>('[placeholder="my-first-post"]')!.readOnly).toBe(true);
  });

  it('发布状态请求完成前保持保存按钮禁用', async () => {
    let finish!: (value: PostDto) => void;
    mocks.publishPost.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await render();
    await click('发布');
    expect(Array.from(document.querySelectorAll('button')).find((b) => b.textContent === '发布中…')!.disabled).toBe(
      true,
    );
    await act(() => finish({ ...post, status: 'published', published_at: '2026-10-01T00:00:00Z' }));
    expect(document.body.textContent).toContain('已发布');
    expect(Array.from(document.querySelectorAll('button')).find((b) => b.textContent === '发布')!.disabled).toBe(false);
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('已发布到网站');
  });

  it('现有已发布内容保存后立即上线，网站请求完成前保持按钮禁用', async () => {
    const published = { ...post, status: 'published' as const, published_at: '2026-10-01T00:00:00Z' };
    loadPost(published);
    let finish!: (result: { ok: boolean }) => void;
    mocks.triggerBuild.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await render();
    expect(document.body.textContent).not.toContain('已发布到网站');
    await title('新的已发布标题');
    await click('发布');
    expect(mocks.updatePost).toHaveBeenCalledTimes(1);
    expect(mocks.publishPost).not.toHaveBeenCalled();
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(1);
    expect(
      Array.from(document.querySelectorAll('button'))
        .filter((b) => ['发布中…', '保存中…', '删除'].includes(b.textContent ?? ''))
        .every((b) => b.disabled),
    ).toBe(true);
    expect(document.body.textContent).not.toContain('已发布到网站');
    await act(() => finish({ ok: true }));
    expect(document.body.textContent).toContain('已发布到网站');
  });

  it.each(['failed-result', 'network-error'])(
    '新建文章网站发布失败后保留原编辑页，可重试且不重复创建：%s',
    async (failure) => {
      const published = { ...post, title: '新文', status: 'published' as const, published_at: '2026-10-01T00:00:00Z' };
      mocks.createPost.mockImplementation(async (input: PostInput) => createPost(input, published.slug));
      loadPost(published);
      if (failure === 'failed-result') mocks.triggerBuild.mockResolvedValueOnce({ ok: false, log: 'server internals' });
      else mocks.triggerBuild.mockRejectedValueOnce(new Error('network details'));
      const router = await render('/articles/new');
      await title('新文');
      await click('发布');
      expect(router.state.location.pathname).toBe('/articles/new');
      expect(mocks.createPost).toHaveBeenCalledTimes(1);
      expect(document.body.textContent).toContain('内容已保存，网站发布失败，请重试');
      expect(document.body.textContent).not.toContain('已发布到网站');
      expect(document.body.textContent).not.toMatch(/server internals|network details/);
      const updatesBeforeRetry = mocks.updatePost.mock.calls.length;
      const statusCallsBeforeRetry = mocks.publishPost.mock.calls.length;
      await click('重试网站发布');
      expect(mocks.createPost).toHaveBeenCalledTimes(1);
      expect(mocks.updatePost).toHaveBeenCalledTimes(updatesBeforeRetry);
      expect(mocks.publishPost).toHaveBeenCalledTimes(statusCallsBeforeRetry);
      expect(mocks.triggerBuild).toHaveBeenCalledTimes(2);
      expect(router.state.location.pathname).toBe('/articles/9');
      expect(document.body.textContent).toContain('已发布到网站');
    },
  );

  it('发布失败后再次点发布使用已有ID保存新修改', async () => {
    const published = { ...post, status: 'published' as const, published_at: '2026-10-01T00:00:00Z' };
    mocks.createPost.mockImplementation(async (input: PostInput) => createPost(input, published.slug));
    loadPost(published);
    mocks.triggerBuild.mockResolvedValueOnce({ ok: false });
    await render('/articles/new');
    await title('初稿');
    await click('发布');
    await title('重试前修改');
    await click('发布');
    expect(mocks.createPost).toHaveBeenCalledTimes(1);
    expect(mocks.updatePost).toHaveBeenCalledWith(
      9,
      expect.objectContaining({ title: '重试前修改' }),
      expect.any(Number),
    );
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(2);
  });

  it('导航页发布也一次点击保存并上线', async () => {
    const page = { ...post, is_page: true };
    loadPost(page);
    await render();
    await click('发布');
    expect(mocks.updatePost).toHaveBeenCalledWith(9, expect.objectContaining({ is_page: true }), expect.any(Number));
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('已发布到网站');
  });

  it('网站发布期间图片上传完成时保留未保存标记并区分上线版本', async () => {
    let finish!: (result: { ok: boolean }) => void;
    mocks.triggerBuild.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await render();
    await click('发布');
    await act(() => mocks.changeContent!('发布时新增图片'));
    await act(() => finish({ ok: true }));
    expect(document.body.textContent).toContain('未保存');
    expect(document.querySelector('[data-content]')!.textContent).toBe('发布时新增图片');
    expect(document.body.textContent).toContain('保存的版本已发布到网站，还有未保存的修改');
  });

  it('同一轮连续点击发布只保存一次，等待网站上线时不会重入', async () => {
    let finish!: (result: { ok: boolean }) => void;
    mocks.triggerBuild.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await render();
    const publish = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === '发布')!;
    await act(() => {
      publish.click();
      publish.click();
    });
    expect(mocks.updatePost).toHaveBeenCalledTimes(1);
    expect(mocks.publishPost).toHaveBeenCalledTimes(1);
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(1);
    await act(() => finish({ ok: true }));
  });

  it('撤回失败后可以直接重试网站更新，无需再次撤回数据库内容', async () => {
    const published = { ...post, status: 'published' as const, published_at: '2026-10-01T00:00:00Z' };
    loadPost(published);
    mocks.triggerBuild.mockResolvedValueOnce({ ok: false });
    await render();
    await click('保存并撤回为草稿');
    expect(document.body.textContent).toContain('网站发布失败');
    await click('重试网站发布');
    expect(mocks.unpublishPost).toHaveBeenCalledTimes(1);
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).toContain('已从网站撤回');
  });

  it('已发布文章删除后等待网站更新，失败可重试且不会重复删除', async () => {
    loadPost({ ...post, status: 'published', published_at: '2026-10-01T00:00:00Z' });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mocks.triggerBuild.mockResolvedValueOnce({ ok: false });
    const router = await render();
    await click('删除');
    expect(mocks.deletePost).toHaveBeenCalledWith(9, expect.any(Number));
    expect(router.state.location.pathname).toBe('/articles/9');
    expect(document.body.textContent).toContain('内容已删除，网站更新失败，请重试');
    expect(document.querySelector('fieldset')!.disabled).toBe(true);
    await click('重试网站发布');
    expect(mocks.deletePost).toHaveBeenCalledTimes(1);
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(2);
    expect(router.state.location.pathname).toBe('/articles');
  });

  it('删除未发布的草稿不触发网站更新', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const router = await render();
    await click('删除');
    expect(mocks.deletePost).toHaveBeenCalledTimes(1);
    expect(mocks.triggerBuild).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe('/articles');
  });

  it('内容删除后尚未完成的图片上传不会重新标记编辑器或阻止离开', async () => {
    loadPost({ ...post, status: 'published', published_at: '2026-10-01T00:00:00Z' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    let finish!: (result: { ok: boolean }) => void;
    mocks.triggerBuild.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const router = await render();
    await click('删除');
    await act(() => mocks.changeContent!('删除期间上传完成'));
    expect(document.body.textContent).not.toContain('未保存');
    expect(document.querySelector('[data-content]')!.textContent).toBe('正文');
    await act(() => finish({ ok: true }));
    expect(router.state.location.pathname).toBe('/articles');
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});
