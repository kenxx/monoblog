// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { articleVersion, readArticleRecovery, writeArticleRecovery } from '../lib/article-recovery';
import { click, loadPost, mocks, post, render, title } from './article-edit-test-support';

describe('文章草稿恢复', () => {
  beforeEach(() => localStorage.clear());

  it('检测过时副本，恢复到编辑器而不保存或发布，手动保存后清除副本', async () => {
    writeArticleRecovery(localStorage, 9, 'old-tab', {
      base: articleVersion({ ...post, content_md: '较旧的服务器正文' }),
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
    expect(mocks.updatePost).toHaveBeenCalledWith(9, expect.objectContaining({ title: '恢复出来的标题' }));
    expect(readArticleRecovery(localStorage, 9, 'check')).toEqual([]);
    expect(mocks.triggerBuild).not.toHaveBeenCalled();
  });

  it('阻止已在别处修改的文章被静默覆盖，保留用户输入', async () => {
    await render();
    await title('本地修改');
    loadPost({ ...post, title: '另一个标签页修改' });
    await click('保存草稿');
    expect(document.body.textContent).toContain('文章已在其他地方更新');
    expect(mocks.updatePost).not.toHaveBeenCalled();
    expect(readArticleRecovery(localStorage, 9, 'check')[0].form.title).toBe('本地修改');
  });
});
