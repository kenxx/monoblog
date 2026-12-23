// @vitest-environment jsdom
import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { readArticleRecovery, writeArticleRecovery } from '../lib/article-recovery';
import { click, loadPost, mocks, post, render, title } from './article-edit-test-support';

describe('文章草稿恢复', () => {
  beforeEach(() => localStorage.clear());

  it('检测过时副本，恢复到编辑器而不保存或发布，手动保存后清除副本', async () => {
    writeArticleRecovery(localStorage, 9, 'old-tab', {
      base: 'legacy-whole-document-base',
      slugTouched: true,
      form: {
        title: '恢复出来的标题',
        slug: post.slug,
        categoryId: '',
        tagIds: [],
        summary: '',
        commentsEnabled: true,
        isPage: false,
        navOrder: 0,
        content: '恢复出来的正文',
        coverUrl: '',
      },
    });
    await render();
    expect(document.body.textContent).toContain('服务器版本已变');
    await click('恢复旧副本到编辑器');
    expect(document.body.textContent).toContain('已恢复到编辑器，尚未保存或发布');
    expect(mocks.updatePost).not.toHaveBeenCalled();
    expect(mocks.triggerBuild).not.toHaveBeenCalled();

    await click('保存草稿');
    expect(mocks.updatePost).toHaveBeenCalledWith(
      9,
      expect.objectContaining({ title: '恢复出来的标题' }),
      expect.any(Number),
    );
    expect(readArticleRecovery(localStorage, 9, 'check')).toEqual([]);
    expect(mocks.triggerBuild).not.toHaveBeenCalled();
  });

  it('阻止已在别处修改的文章被静默覆盖，保留用户输入', async () => {
    await render();
    await title('本地修改');
    loadPost({ ...post, revision: post.revision + 1, title: '另一个标签页修改' });
    await click('保存草稿');
    expect(document.body.textContent).toContain('文章已在其他地方更新');
    expect(mocks.updatePost).toHaveBeenCalledExactlyOnceWith(9, expect.any(Object), post.revision);
    expect(readArticleRecovery(localStorage, 9, 'check')[0].form.title).toBe('本地修改');
  });
  it('保留缺少有效服务器版本时的本地修改，并阻止保存和发布', async () => {
    loadPost({ ...post, revision: 0 });
    await render();
    await title('版本缺失时的修改');
    await click('保存草稿');
    expect(document.body.textContent).toContain('未取得当前文章版本');
    expect(mocks.updatePost).not.toHaveBeenCalled();
    expect(mocks.createPost).not.toHaveBeenCalled();
    expect(readArticleRecovery(localStorage, 9, 'check')[0].form.title).toBe('版本缺失时的修改');
    await click('发布');
    expect(mocks.publishPost).not.toHaveBeenCalled();
    expect(mocks.triggerBuild).not.toHaveBeenCalled();
  });

  it('flushes the most recent unsaved text on pagehide before the debounce', async () => {
    await render();
    await title('前一版');
    await title('最后一版');
    await act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    const copies = readArticleRecovery(localStorage, 9, 'check');
    expect(copies).toHaveLength(1);
    expect(copies[0].form.title).toBe('最后一版');
    expect(copies[0].base).toBe(`r:${post.revision}`);
  });
});
