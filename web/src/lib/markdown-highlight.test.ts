import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkStringify from 'remark-stringify';
import { remarkHighlight } from './markdown-highlight';
import { renderMarkdownFull } from './markdown';

function dom(html: string) {
  return new JSDOM(html).window.document;
}

describe('shared highlight Markdown syntax', () => {
  it('renders inline Markdown inside semantic marks in paragraphs, lists and tables', async () => {
    const { html } = await renderMarkdownFull(
      '==强调 **粗体** [链接](/post/)==\n\n- ==列表==\n\n| 标题 |\n| --- |\n| ==单元格== |',
    );
    const document = dom(html);
    expect([...document.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual([
      '强调 粗体 链接',
      '列表',
      '单元格',
    ]);
    expect(document.querySelector('mark strong')?.textContent).toBe('粗体');
    expect(document.querySelector('mark a')?.getAttribute('href')).toBe('/post/');
  });

  it('keeps color, inline code and math inside highlights with correct heading text', async () => {
    const result = await renderMarkdownFull('# ==<color=red>红色 **重点**</color> `code` $x^2$==');
    const document = dom(result.html);
    expect(document.querySelector('mark span[style="color:red"] strong')?.textContent).toBe('重点');
    expect(document.querySelector('mark code')?.textContent).toBe('code');
    expect(document.querySelector('mark .katex')).not.toBeNull();
    expect(result.toc).toEqual([{ level: 1, id: '红色-重点-code-x2', text: '红色 重点 code x^2' }]);
  });

  it('does not recognize delimiters inside code, math or HTML attributes', async () => {
    const result = await renderMarkdownFull(
      '`==代码==` and $a==b$\n\n```text\n==围栏==\n```\n\n<span data-example="==属性==">HTML</span>',
    );
    const document = dom(result.html);
    expect(document.querySelectorAll('mark')).toHaveLength(0);
    expect(document.querySelector('p code')?.textContent).toBe('==代码==');
    expect(document.querySelector('pre code')?.textContent).toBe('==围栏==\n');
    expect(document.querySelector('[data-example]')?.getAttribute('data-example')).toBe('==属性==');
  });

  it.each(['\\==转义==', '&#61;&#61;示例==', '==未闭合', '===三字符===', '=单字符=', '== 空格 ==', '===='])(
    'leaves literal or incomplete syntax unchanged: %s',
    async (source) => {
      const document = dom((await renderMarkdownFull(source)).html);
      expect(document.querySelectorAll('mark')).toHaveLength(0);
    },
  );

  it('supports adjacent and CJK highlights without changing ordinary double hyphens', async () => {
    const document = dom((await renderMarkdownFull('==甲== 和 ==乙==，中==重点==文。 --正常-- ~~删除~~')).html);
    expect([...document.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual(['甲', '乙', '重点']);
    expect(document.querySelector('p')?.textContent).toContain('--正常--');
    expect(document.querySelector('del')?.textContent).toBe('删除');
  });

  it('strips metadata before rendering without expanding its syntax', async () => {
    const result = await renderMarkdownFull(
      '<metadata>\ntitle: "==私有标题=="\nsummary: 说明\n</metadata>\n\n==正文==',
    );
    expect(dom(result.html).querySelector('mark')?.textContent).toBe('正文');
    expect(result.html).not.toContain('私有标题');
  });

  it('allows highlighted images and keeps formatting out of their alt text', async () => {
    const document = dom((await renderMarkdownFull('==![==说明==](/image.png)==')).html);
    expect(document.querySelector('mark img')?.getAttribute('src')).toBe('/image.png');
    expect(document.querySelector('img')?.getAttribute('alt')).toBe('说明');
  });

  it('serializes a highlight node and escapes literal equal pairs', async () => {
    const processor = unified().use(remarkParse).use(remarkStringify).use(remarkHighlight);
    const highlighted = processor.runSync(processor.parse('==文字=='));
    expect(processor.stringify(highlighted as Parameters<typeof processor.stringify>[0])).toBe('==文字==\n');
    const literal = processor.stringify({
      type: 'root',
      children: [{ type: 'paragraph', children: [{ type: 'text', value: 'literal ==文字==' }] }],
    });
    expect(dom((await renderMarkdownFull(literal)).html).querySelectorAll('mark')).toHaveLength(0);
    expect(dom((await renderMarkdownFull(literal)).html).querySelector('p')?.textContent).toBe('literal ==文字==');
  });
});
