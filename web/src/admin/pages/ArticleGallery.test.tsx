// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArticleGalleryCard, ArticleGalleryPage } from './ArticleGallery';
import type { ArticleGalleryDto } from '../api/client';
import { galleryImages } from './useArticleGallery';

const mocks = vi.hoisted(() => ({ getArticleGallery: vi.fn(), saveSettings: vi.fn(), triggerBuild: vi.fn() }));
vi.mock('../api/client', () => ({ adminApi: mocks }));
let root: ReturnType<typeof createRoot>;
const base: ArticleGalleryDto = {
  name: '文章相册',
  description: '自动收集封面与正文图片',
  enabled: false,
  posts: [
    {
      id: 2,
      title: '山中漫步',
      slug: 'mountains',
      published_at: '2026-10-04',
      cover_url: '/uploads/cover.png',
      content_md: '![封面说明](/uploads/cover.png)\n\n![林间](forest.jpg)',
    },
  ],
};
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.getArticleGallery.mockResolvedValue(base);
  mocks.saveSettings.mockResolvedValue({ ok: true });
  mocks.triggerBuild.mockResolvedValue({ ok: true });
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.restoreAllMocks();
});
async function render(page = <ArticleGalleryPage />) {
  const router = createMemoryRouter([{ path: '/', element: page }]);
  await act(() => root.render(<RouterProvider router={router} />));
}
function button(text: string, scope: ParentNode = document) {
  return [...scope.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === text)!;
}
async function click(text: string, scope: ParentNode = document) {
  await act(() => button(text, scope).click());
}
function dialog() {
  return [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((panel) => !panel.closest('[hidden]'))!;
}
async function fill(control: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(() => {
    const prototype =
      control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(control, value);
    control.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

describe('default article album in admin', () => {
  it('shows the default card while the public gallery is disabled, even with no posts', async () => {
    mocks.getArticleGallery.mockResolvedValue({ ...base, posts: [] });
    await render(<ArticleGalleryCard />);
    expect(document.querySelector('a[href="/albums/article-images"]')).not.toBeNull();
    expect(document.body.textContent).toContain('默认相册 · 自动收集 · 公开站隐藏');
    expect(document.body.textContent).toContain('0 张');
    expect(button('编辑信息').disabled).toBe(false);
    expect(mocks.saveSettings).not.toHaveBeenCalled();
  });

  it('uses saved album metadata and supports searching its description', async () => {
    mocks.getArticleGallery.mockResolvedValue({ ...base, name: '文章摄影', description: '林间光线' });
    const match = vi.fn();
    await render(<ArticleGalleryCard search="林间" onMatchChange={match} />);
    expect(document.body.textContent).toContain('文章摄影');
    expect(match).toHaveBeenLastCalledWith(true);
    expect(document.querySelector('#root [hidden]')).toBeNull();
    await render(<ArticleGalleryCard search="不存在" onMatchChange={match} />);
    expect(match).toHaveBeenLastCalledWith(false);
    expect(document.querySelector('#root [hidden]')).not.toBeNull();
  });

  it('collects covers and body images once per article, preserving image and original-post navigation', async () => {
    await render();
    const thumbnails = [...document.querySelectorAll<HTMLButtonElement>('button[aria-label^="查看大图"]')];
    expect(thumbnails).toHaveLength(2);
    expect(document.querySelector('a[href="/articles/2"]')).not.toBeNull();
    await act(() => thumbnails[0].click());
    expect(dialog().querySelector('img')?.getAttribute('src')).toBe('/uploads/cover.png');
    expect(dialog().querySelector('a')?.getAttribute('href')).toBe('/posts/mountains/');
    expect(button('上一张', dialog()).disabled).toBe(true);
    await click('下一张', dialog());
    expect(dialog().querySelector('img')?.getAttribute('src')).toBe('/posts/mountains/forest.jpg');
    expect(button('下一张', dialog()).disabled).toBe(true);
  });

  it('ignores code, metadata, unsafe URLs and inert author HTML without executing it', () => {
    const images = galleryImages([
      {
        ...base.posts[0]!,
        content_md:
          '<metadata>\ntitle: test\nsummary: "![private](/private.png)"\n</metadata>\n\n' +
          '```md\n![code](/code.png)\n```\n\n<img src="/ok.png" onerror="window.bad=true"><script>window.bad=true</script>\n' +
          '<template><img src="/private.png"></template>\n\n![unsafe](javascript:alert)\n\n![math](/body.png)',
      },
    ]);
    expect(images.map((image) => image.url)).toEqual(['/uploads/cover.png', '/ok.png', '/body.png']);
    expect(document.querySelector('img[src="/ok.png"]')).toBeNull();
    expect('bad' in window).toBe(false);
  });

  it('preserves failed edits, blocks duplicate submissions and publishes saved changes once', async () => {
    const save = pending<{ ok: boolean }>();
    mocks.saveSettings.mockReturnValueOnce(save.promise);
    await render();
    await click('编辑信息');
    const panel = dialog();
    await fill(panel.querySelector('input')!, '摄影札记');
    await fill(panel.querySelector('textarea')!, '第一行\n第二行');
    await act(() => panel.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await act(() => {
      panel.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      panel.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(mocks.saveSettings).toHaveBeenCalledTimes(1);
    expect(panel.querySelector('fieldset')!.disabled).toBe(true);
    await act(() => save.reject(new Error('网络中断')));
    expect(panel.querySelector('input')!.value).toBe('摄影札记');
    expect(panel.querySelector('textarea')!.value).toBe('第一行\n第二行');
    expect(panel.textContent).toContain('网络中断');
    expect(mocks.triggerBuild).not.toHaveBeenCalled();
    await click('保存并更新网站', panel);
    expect(mocks.saveSettings).toHaveBeenLastCalledWith({
      article_gallery_name: '摄影札记',
      article_gallery_description: '第一行\n第二行',
      article_gallery_enabled: '1',
    });
    expect(document.querySelector('h1')!.textContent).toBe('摄影札记');
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('网站已更新');
  });

  it('retries a failed website update without repeating a successful metadata save', async () => {
    mocks.triggerBuild.mockResolvedValueOnce({ ok: false });
    await render();
    await click('编辑信息');
    await fill(dialog().querySelector('textarea')!, '');
    await click('保存并更新网站', dialog());
    expect(document.body.textContent).toContain('相册信息已保存，网站更新失败');
    expect(mocks.saveSettings).toHaveBeenCalledTimes(1);
    expect(mocks.saveSettings.mock.calls[0]![0].article_gallery_description).toBe('');
    await click('重试网站更新');
    expect(mocks.saveSettings).toHaveBeenCalledTimes(1);
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).toContain('网站已更新');
  });

  it('keeps a failed publication retry visible when a renamed album stops matching the search', async () => {
    mocks.triggerBuild.mockResolvedValueOnce({ ok: false });
    const match = vi.fn();
    await render(<ArticleGalleryCard search="文章相册" onMatchChange={match} />);
    await click('编辑信息');
    await fill(dialog().querySelector('input')!, '摄影札记');
    await click('保存并更新网站', dialog());
    expect(match).toHaveBeenLastCalledWith(true);
    expect(button('重试网站更新').closest('[hidden]')).toBeNull();
    await click('重试网站更新');
    expect(mocks.saveSettings).toHaveBeenCalledTimes(1);
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(2);
    expect(match).toHaveBeenLastCalledWith(false);
  });

  it('makes gallery load failures explicit and allows retrying without any mutation', async () => {
    mocks.getArticleGallery.mockRejectedValueOnce(new Error('请重启新版 API'));
    await render();
    expect(document.body.textContent).toContain('请重启新版 API');
    expect(button('编辑信息').disabled).toBe(true);
    await click('重试加载');
    expect(document.querySelectorAll('button[aria-label^="查看大图"]')).toHaveLength(2);
    expect(button('编辑信息').disabled).toBe(false);
    expect(mocks.saveSettings).not.toHaveBeenCalled();
    expect(mocks.triggerBuild).not.toHaveBeenCalled();
  });
});
