// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import type { PostDto, TagDto } from '../api/client';
import { readMetadata } from '../../lib/markdown-metadata';
import { click, loadPost, mocks, post, render, tagName, title } from './article-edit-test-support';

describe('文章编辑与元数据', () => {
  it('文章设置默认收起，浮动按钮打开抽屉，关闭再打开仍保留修改', async () => {
    await render('/articles/9', false);
    const trigger = document.querySelector<HTMLButtonElement>('[aria-label="打开文章设置"]')!;
    const drawer = document.getElementById(trigger.getAttribute('aria-controls')!)!;
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(drawer.closest('[hidden]')).not.toBeNull();
    expect(document.body.style.overflow).not.toBe('hidden');
    await act(() => {
      trigger.focus();
      trigger.click();
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(drawer.closest('[hidden]')).toBeNull();
    expect(document.body.style.overflow).toBe('hidden');
    await title('抽屉中编辑');
    await act(() => drawer.querySelector<HTMLButtonElement>('[aria-label="关闭弹窗"]')!.click());
    expect(document.activeElement).toBe(trigger);
    await act(() => trigger.click());
    expect(document.querySelector<HTMLInputElement>('aside [placeholder="文章标题"]')!.value).toBe('抽屉中编辑');
    await click('保存草稿');
    expect(mocks.updatePost).toHaveBeenCalledWith(
      9,
      expect.objectContaining({ title: '抽屉中编辑' }),
      expect.any(Number),
    );
  });

  it('编辑页当场创建标签后自动选中，保存文章携带新标签ID', async () => {
    await render();
    await tagName(' 新标签 ');
    await click('创建并选中');
    expect(mocks.createTag).toHaveBeenCalledExactlyOnceWith({ name: '新标签' });
    const tag = Array.from(document.querySelectorAll('button')).find((button) => button.textContent === '新标签')!;
    expect(tag.getAttribute('aria-pressed')).toBe('true');
    expect(document.body.textContent).toContain('未保存');
    expect(document.querySelector<HTMLInputElement>('[aria-label="新标签名称"]')!.value).toBe('');
    await click('保存草稿');
    expect(mocks.updatePost).toHaveBeenCalledWith(9, expect.objectContaining({ tags: [23] }), expect.any(Number));
    expect(readMetadata(mocks.updatePost.mock.calls[0][1].content_md).body).toBe('正文');
    expect(mocks.triggerBuild).not.toHaveBeenCalled();
  });

  it('创建标签期间顶栏保存发布和封面上传均禁用，失败后保留名称并恢复操作可重试', async () => {
    let fail!: (error: Error) => void;
    mocks.createTag.mockImplementationOnce(
      () =>
        new Promise<TagDto>((_resolve, reject) => {
          fail = reject;
        }),
    );
    await render();
    await tagName('新标签');
    await click('创建并选中');
    const save = Array.from(document.querySelectorAll('button')).find((button) => button.textContent === '保存草稿')!;
    const publish = Array.from(document.querySelectorAll('button')).find((button) => button.textContent === '发布')!;
    const upload = Array.from(document.querySelectorAll('button')).find((button) => button.textContent === '上传封面')!;
    expect(save.disabled).toBe(true);
    expect(publish.disabled).toBe(true);
    expect(upload.disabled).toBe(true);
    const cover = document.querySelector<HTMLInputElement>('aside [aria-label="选择文章封面图片"]')!;
    expect(cover.disabled).toBe(true);
    Object.defineProperty(cover, 'files', {
      configurable: true,
      value: [new File(['image'], 'cover.png', { type: 'image/png' })],
    });
    await act(() => {
      save.click();
      publish.click();
      cover.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(mocks.updatePost).not.toHaveBeenCalled();
    expect(mocks.publishPost).not.toHaveBeenCalled();
    expect(mocks.uploadCover).not.toHaveBeenCalled();
    await act(() => fail(new Error('标签暂时无法创建')));
    expect(document.body.textContent).toContain('标签暂时无法创建');
    expect(document.querySelector<HTMLInputElement>('[aria-label="新标签名称"]')!.value).toBe('新标签');
    expect(save.disabled).toBe(false);
    expect(publish.disabled).toBe(false);
    expect(upload.disabled).toBe(false);
    expect(cover.disabled).toBe(false);
    expect(document.body.textContent).not.toContain('未保存');
    await click('创建并选中');
    expect(mocks.createTag).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    await click('发布');
    expect(mocks.updatePost).toHaveBeenCalledWith(9, expect.objectContaining({ tags: [23] }), expect.any(Number));
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(1);
  });

  it('元数据面板封面位于正文之前，侧栏封面与它共享同一个值', async () => {
    await render();
    const cover = document.querySelector('section[aria-label="文章封面"]')!;
    const content = document.querySelector('[data-content]')!;
    expect(cover.closest('aside')).toBeNull();
    expect(document.querySelector('[data-editor]')!.contains(cover)).toBe(true);
    expect(cover.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(cover.querySelector('h2')!.textContent).toBe('文章封面');
    expect(document.querySelector('aside section[aria-label="文章封面"]')).not.toBeNull();
    const addresses = [...document.querySelectorAll<HTMLInputElement>('[placeholder="图片地址，或在下方上传"]')];
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        addresses[1],
        '/uploads/media/shared.png',
      );
      addresses[1].dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(addresses.map((address) => address.value)).toEqual([
      '/uploads/media/shared.png',
      '/uploads/media/shared.png',
    ]);
  });

  it('读取已有封面，移除后保存显式 null，不改变正文', async () => {
    loadPost({ ...post, cover_url: '/uploads/media/cover.png' });
    await render();
    expect(document.querySelector<HTMLInputElement>('[placeholder="图片地址，或在下方上传"]')!.value).toBe(
      '/uploads/media/cover.png',
    );
    await click('移除封面');
    await click('保存草稿');
    expect(mocks.updatePost.mock.calls[0][1]).toMatchObject({ cover_url: null });
    expect(readMetadata(mocks.updatePost.mock.calls[0][1].content_md).body).toBe('正文');
  });

  it('封面上传时收起抽屉仍能完成，发布随上传状态恢复并携带新封面', async () => {
    let finish!: (value: { url: string; key: string }) => void;
    mocks.uploadCover.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await render();
    const file = new File(['image'], 'cover.png', { type: 'image/png' });
    const input = document.querySelector<HTMLInputElement>('aside input[type="file"]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await act(() => input.dispatchEvent(new Event('change', { bubbles: true })));
    const publish = Array.from(document.querySelectorAll('button')).find((button) => button.textContent === '发布')!;
    expect(publish.disabled).toBe(true);
    expect(mocks.uploadCover).toHaveBeenCalledWith(file);
    await act(() => document.querySelector<HTMLButtonElement>('[aria-label="关闭弹窗"]')!.click());
    expect(document.querySelector('aside')!.closest('[hidden]')).not.toBeNull();
    await act(() => finish({ url: '/uploads/media/new-cover.png', key: 'media/new-cover.png' }));
    expect(publish.disabled).toBe(false);
    expect(document.body.textContent).toContain('未保存');
    await click('发布');
    expect(mocks.updatePost.mock.calls[0][1]).toMatchObject({ cover_url: '/uploads/media/new-cover.png' });
    expect(readMetadata(mocks.updatePost.mock.calls[0][1].content_md).body).toBe('正文');
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(1);
  });

  it('封面上传失败保留原封面，重新开放保存并显示错误', async () => {
    loadPost({ ...post, cover_url: '/uploads/media/old.png' });
    mocks.uploadCover.mockRejectedValueOnce(new Error('文件上传失败'));
    await render();
    const input = document.querySelector<HTMLInputElement>('aside input[type="file"]')!;
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [new File(['image'], 'cover.png', { type: 'image/png' })],
    });
    await act(() => input.dispatchEvent(new Event('change', { bubbles: true })));
    expect(document.body.textContent).toContain('文件上传失败');
    expect(document.querySelector<HTMLInputElement>('[placeholder="图片地址，或在下方上传"]')!.value).toBe(
      '/uploads/media/old.png',
    );
    expect(
      Array.from(document.querySelectorAll('button')).find((button) => button.textContent === '发布')!.disabled,
    ).toBe(false);
  });

  it('从旧文章切换到新建时重置内容与保存 ID', async () => {
    const router = await render();
    expect(document.querySelector<HTMLInputElement>('[placeholder="文章标题"]')!.value).toBe('原文');
    await act(() => router.navigate('/articles/new'));
    expect(document.querySelector<HTMLInputElement>('[placeholder="文章标题"]')!.value).toBe('');
    await title('新文');
    await click('保存草稿');
    expect(mocks.createPost).toHaveBeenCalledTimes(1);
    expect(mocks.createPost.mock.calls[0][0].slug).toBeUndefined();
    expect(mocks.createPost.mock.calls[0][0].comments_enabled).toBe(true);
    expect(mocks.updatePost).toHaveBeenCalledExactlyOnceWith(
      9,
      expect.objectContaining({ content_md: expect.any(String) }),
      expect.any(Number),
    );
    expect(readMetadata(mocks.updatePost.mock.calls[0][1].content_md).metadata?.slug).toBe('original');
    expect(mocks.triggerBuild).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe('/articles/9');
  });

  it('图片上传在保存期间完成时仍保留未保存标记', async () => {
    let finish!: (value: PostDto) => void;
    mocks.updatePost.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await render();
    await title('修改标题');
    await click('保存草稿');
    await act(() => mocks.changeContent!('新增图片'));
    await act(() => finish({ ...post, title: '修改标题' }));
    expect(document.body.textContent).toContain('未保存');
    expect(document.querySelector('[data-content]')!.textContent).toBe('新增图片');
  });
});
