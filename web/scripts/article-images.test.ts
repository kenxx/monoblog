import { describe, expect, it } from 'vitest';
import { articleImageHref } from '../src/lib/article-images';
import type { ContentPost } from '../src/lib/content';
import { collectArticleImages } from './article-images';

function post(id: number, contentMd = '', patch: Partial<ContentPost> = {}): ContentPost {
  return {
    id,
    slug: `post-${id}`,
    title: `文章 ${id}`,
    summary: '',
    contentMd,
    category: null,
    tags: [],
    publishedAt: '2026-10-04T10:00:00Z',
    updatedAt: '2026-10-04T10:00:00Z',
    commentsEnabled: false,
    ...patch,
  };
}

describe('文章图片提取', () => {
  it('高亮中的图片和说明与公开Markdown渲染共用语法，代码示例仍不收集', () => {
    const markdown = '==![==说明==](/uploads/highlight.png)==\n\n`![==示例==](/example.png)`';
    expect(collectArticleImages([post(1, markdown)]).map((image) => [image.url, image.alt])).toEqual([
      ['/uploads/highlight.png', '说明'],
    ]);
  });

  it('按正文顺序收集普通、完整引用、省略和快捷引用，不收未使用或未定义的引用', () => {
    const markdown = [
      '![普通](/uploads/inline.png)',
      '![完整引用][PhOtO]',
      '![省略引用][]',
      '![快捷引用]',
      '![未定义][missing]',
      '[photo]: ../shared/reference.png "引用标题"',
      '[省略引用]: /uploads/collapsed.png',
      '[快捷引用]: https://example.test/shortcut.png',
      '[unused]: /unused.png',
    ].join('\n\n');
    const images = collectArticleImages([post(1, markdown)]);
    expect(images.map((image) => [image.url, image.alt])).toEqual([
      ['/uploads/inline.png', '普通'],
      ['/posts/shared/reference.png', '完整引用'],
      ['/uploads/collapsed.png', '省略引用'],
      ['https://example.test/shortcut.png', '快捷引用'],
    ]);
  });

  it('支持多行HTML img与实体，alt为空时使用title，图片套链接仍收图片src', () => {
    const markdown = [
      '<img\n src="/uploads/html.png?x=1&amp;y=2"\n alt="A &amp; B &lt;文字&gt;">',
      '<img src="/uploads/title.png" alt="" title="标题 &amp; 说明">',
      '[![Markdown 图片](thumb.png)](https://example.test/not-an-image/)',
      '<a href="/posts/other/"><img src="/uploads/linked.png" alt="链接内图片"></a>',
    ].join('\n\n');
    expect(collectArticleImages([post(1, markdown)]).map((image) => [image.url, image.alt])).toEqual([
      ['/uploads/html.png?x=1&y=2', 'A & B <文字>'],
      ['/uploads/title.png', '标题 & 说明'],
      ['/posts/post-1/thumb.png', 'Markdown 图片'],
      ['/uploads/linked.png', '链接内图片'],
    ]);
  });

  it('忽略代码块、行内代码、转义图片、HTML代码容器、SVG及Mermaid中的假图片', () => {
    const markdown = [
      '```markdown\n![假的](/fenced.png)\n<img src="/fenced-html.png">\n```',
      '    ![缩进代码](/indented.png)',
      '`![行内代码](/inline-code.png)`',
      '`<img src="/inline-html.png">`',
      '\\![转义图片](/escaped.png)',
      '<pre><img src="/html-pre.png"></pre>',
      '<code><img src="/html-code.png"></code>',
      '<svg><foreignObject><img src="/svg.png"></foreignObject></svg>',
      '```mermaid\ngraph LR\nA["<img src=\'/mermaid.png\'>"]-->B\n```',
      '<template><img src="/template.png"></template>',
      '<script>document.write("<img src=\'/script.png\'>")</script>',
      '![真的](/uploads/real.png)',
    ].join('\n\n');
    expect(collectArticleImages([post(1, markdown)]).map((image) => image.url)).toEqual(['/uploads/real.png']);
  });

  it('按原文章路径解析相对URL，保留远程HTTP(S)，不采用作者HTML的base地址', () => {
    const markdown = [
      '<base href="https://wrong.example.test/">',
      '![本地](/uploads/root.png)',
      '![相对](./photos/../relative.png?size=large#view)',
      '![父目录](../shared.png)',
      '![远程](HTTPS://EXAMPLE.TEST:443/photos/../remote.png)',
      '![HTTP](http://example.test:80/image.png)',
    ].join('\n\n');
    expect(collectArticleImages([post(1, markdown)]).map((image) => image.url)).toEqual([
      '/uploads/root.png',
      '/posts/post-1/relative.png?size=large#view',
      '/posts/shared.png',
      'https://example.test/remote.png',
      'http://example.test/image.png',
    ]);
  });

  it.each([
    '',
    '   ',
    '#fragment',
    '//external.example.test/image.png',
    'data:image/png;base64,abc',
    'javascript:alert(1)',
    'blob:https://example.test/id',
    'file:///private/image.png',
    'https:example.test/image.png',
    'https://user:password@example.test/image.png',
    'https://user@example.test/image.png',
    '/uploads/back\\slash.png',
    '/uploads/back%5Cslash.png',
    '/uploads/new\nline.png',
    '/uploads/tab\tname.png',
    '/uploads/nul\u0000name.png',
    '/uploads/control%00name.png',
    '/uploads/control%0Aname.png',
    '/uploads/control%7Fname.png',
    '/uploads/bad%ZZ.png',
  ])('拒绝不安全或无效的正文图片和封面地址：%j', (url) => {
    const images = collectArticleImages([post(1, `<img src="${url}">`, { coverUrl: url })]);
    expect(images).toEqual([]);
  });

  it('过滤remark编码后的反斜杠，以及HTML实体中的协议相对地址和控制字符', () => {
    const markdown = [
      '![反斜杠](<https://example.test/back\\slash.png>)',
      '<img src="&#47;&#47;example.test/image.png">',
      '<img src="/uploads/a&#10;b.png">',
    ].join('\n\n');
    expect(collectArticleImages([post(1, markdown)])).toEqual([]);
  });

  it('同文按规范URL去重，跨文章保留来源并遵循输入顺序，不重新排序', () => {
    const images = collectArticleImages([
      post(2, '![第一张](https://EXAMPLE.test:443/a/../shared.png)\n\n![重复](https://example.test/shared.png)', {
        publishedAt: '2025-01-01T00:00:00Z',
      }),
      post(1, '![另一篇](https://example.test/shared.png)\n\n![第二张](/uploads/second.png)'),
    ]);
    expect(images.map((image) => [image.postId, image.url, image.alt])).toEqual([
      [2, 'https://example.test/shared.png', '第一张'],
      [1, 'https://example.test/shared.png', '另一篇'],
      [1, '/uploads/second.png', '第二张'],
    ]);
    expect(images[0].id).toBe(images[1].id);
    expect(articleImageHref(images[0])).not.toBe(articleImageHref(images[1]));
    expect(images[0]).toEqual(
      expect.objectContaining({ postSlug: 'post-2', postTitle: '文章 2', publishedAt: '2025-01-01T00:00:00Z' }),
    );
  });

  it('URL完整sha256标识不因图片位置改变，详情路径包含文章ID', () => {
    const first = collectArticleImages([post(1, '![图片](/uploads/stable.png)')])[0];
    const moved = collectArticleImages([post(1, '![新增](/uploads/new.png)\n\n![图片](/uploads/stable.png)')])[1];
    expect(first.id).toMatch(/^[a-f0-9]{64}$/);
    expect(moved.id).toBe(first.id);
    expect(articleImageHref(first)).toBe(`/article-images/1/${first.id}/`);
  });

  it('只有封面的文章也能收集图片，封面相对URL沿用文章路径', () => {
    const images = collectArticleImages([post(1, '', { coverUrl: 'cover.png', publishedAt: null })]);
    expect(images).toHaveLength(1);
    expect(images[0]).toEqual(
      expect.objectContaining({ url: '/posts/post-1/cover.png', alt: '文章 1的封面', publishedAt: null }),
    );
  });

  it('封面优先并与正文去重，首次正文说明取代默认封面说明，不改变排序', () => {
    const images = collectArticleImages([
      post(
        1,
        ['![别的图](/uploads/other.png)', '![具体图说明](/uploads/cover.png)', '![重复说明](/uploads/cover.png)'].join(
          '\n\n',
        ),
        { coverUrl: '/uploads/cover.png' },
      ),
    ]);
    expect(images.map((image) => [image.url, image.alt])).toEqual([
      ['/uploads/cover.png', '具体图说明'],
      ['/uploads/other.png', '别的图'],
    ]);
  });

  it('无正文说明的封面保留默认alt，过滤坏封面不影响有效正文图片', () => {
    const images = collectArticleImages([
      post(1, '![](/uploads/cover.png)', { coverUrl: '/uploads/cover.png' }),
      post(2, '![有效](/uploads/body.png)', { coverUrl: 'javascript:alert(1)' }),
    ]);
    expect(images.map((image) => [image.url, image.alt])).toEqual([
      ['/uploads/cover.png', '文章 1的封面'],
      ['/uploads/body.png', '有效'],
    ]);
  });

  it('元信息封面不作为正文图片重复提取，颜色内的真实图片仍可收集', () => {
    const markdown =
      '<metadata>\ncover: /uploads/metadata-cover.png\nsummary: "<img src=/metadata-summary.png>"\ncustom: "![private](/metadata-only.png)"\n</metadata>\n<color=red>![正文图片](/uploads/body.png)</color>';
    expect(
      collectArticleImages([post(1, markdown, { coverUrl: '/uploads/saved-cover.png' })]).map((image) => [
        image.url,
        image.alt,
      ]),
    ).toEqual([
      ['/uploads/saved-cover.png', '文章 1的封面'],
      ['/uploads/body.png', '正文图片'],
    ]);
  });

  it('代码和公式里的颜色/图片语法不生成相册图片，非法元信息明确失败', () => {
    const markdown =
      '`<color=red>![fake](/inline-fake.png)</color>`\n\n```text\n<color=red>![fake](/fenced-fake.png)</color>\n```\n\n$![fake](/math-fake.png)$\n\n![real](/uploads/real.png)';
    expect(collectArticleImages([post(1, markdown)]).map((image) => image.url)).toEqual(['/uploads/real.png']);
    expect(() =>
      collectArticleImages([post(1, '<metadata>\ntitle: a\ntitle: b\n</metadata>\n![body](/body.png)')]),
    ).toThrow('YAML');
  });
});
