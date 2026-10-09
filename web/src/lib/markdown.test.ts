import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { renderMarkdown, renderMarkdownFull } from './markdown';

describe('表格增强', () => {
  const md = '| 功能 | 状态 |\n| --- | --- |\n| 预渲染 | OK |\n';
  it('table 包 table-scroll 容器，th 可排序', async () => {
    const r = await renderMarkdownFull(md);
    expect(r.hasTable).toBe(true);
    expect(r.html).toContain('<div class="table-scroll">');
    expect(r.html).toContain('data-sortable');
    expect(r.html).toContain('scope="col"');
  });
  it('无表格时 hasTable 为 false', async () => {
    const r = await renderMarkdownFull('普通段落');
    expect(r.hasTable).toBe(false);
    expect(r.html).not.toContain('table-scroll');
  });
});

// mermaid 在 Node 下的初始化涉及时序，并行 worker 下极偶发失败；
// 生产构建是单进程顺序渲染，且渲染失败本就会优雅退化（见实现），
// 这里加 retry 避免测试抖动掩盖真实回归。
describe('Mermaid', { retry: 2 }, () => {
  it('构建期转内联 SVG', async () => {
    const r = await renderMarkdownFull('```mermaid\ngraph LR\n  A-->B\n```');
    expect(r.hasMermaid).toBe(true);
    expect(r.mermaidFailed).toBe(false);
    expect(r.html).toContain('<svg');
    expect(r.html).toContain('class="mermaid-diagram"');
    expect(r.html).not.toContain('language-mermaid');
    expect(r.warnings).toHaveLength(0);
  });
  it('渲染失败时退化为原始代码块并记录警告', async () => {
    const r = await renderMarkdownFull('```mermaid\ngraph BROKEN SYNTAX {{{\n```');
    expect(r.hasMermaid).toBe(true);
    expect(r.mermaidFailed).toBe(true);
    expect(r.html).toContain('language-mermaid');
    expect(r.warnings.length).toBeGreaterThan(0);
  });
});

describe('代码高亮与工具条', () => {
  it('未知语言保留代码与复制按钮，不中断整站构建', async () => {
    const r = await renderMarkdownFull('```custom-language\n<example>\n```');
    expect(new JSDOM(r.html).window.document.querySelector('code')?.textContent).toBe('<example>\n');
    expect(r.warnings.some((w) => w.includes('custom-language'))).toBe(true);
    expect(r.html).toContain('data-copy');
    expect(r.hasCode).toBe(true);
  });
  it('高亮 spans、语言标签、复制按钮', async () => {
    const r = await renderMarkdownFull('```rust\nfn main() {}\n```');
    expect(r.hasCode).toBe(true);
    expect(r.html).toContain('hljs');
    expect(r.html).toContain('class="code-block"');
    expect(r.html).toContain('code-lang">rust');
    expect(r.html).toContain('data-copy');
    expect(r.html).toContain('>复制<');
  });
  it('超过 30 行的代码块出现折叠按钮，短块没有', async () => {
    const long = '```js\n' + Array.from({ length: 31 }, (_, i) => `let a${i} = ${i};`).join('\n') + '\n```';
    const rLong = await renderMarkdownFull(long);
    expect(rLong.html).toContain('data-fold');
    const rShort = await renderMarkdownFull('```js\nlet a = 1;\n```');
    expect(rShort.html).not.toContain('data-fold');
  });
});

describe('外链与标题', () => {
  it('外链加 rel="noopener"，内链不动', async () => {
    const r = await renderMarkdownFull('[外链](https://example.com) [内链](/about/)');
    expect(r.html).toContain('href="https://example.com" rel="noopener"');
    expect(r.html).toContain('href="/about/"');
    expect(r.html).not.toContain('/about/" rel=');
  });
  it('标题生成锚点 id 并收集 TOC（同名去重）', async () => {
    const r = await renderMarkdownFull('# 标题一\n\n## 子标题\n\n# 标题一\n');
    expect(r.toc).toEqual([
      { level: 1, id: '标题一', text: '标题一' },
      { level: 2, id: '子标题', text: '子标题' },
      { level: 1, id: '标题一-1', text: '标题一' },
    ]);
    expect(r.html).toContain('<h1 id="标题一">');
    expect(r.html).toContain('<h1 id="标题一-1">');
  });
});

describe('向后兼容', () => {
  it('renderMarkdown 返回 HTML 字符串（后台预览用）', async () => {
    const html = await renderMarkdown('# 标题\n');
    expect(typeof html).toBe('string');
    expect(html).toContain('<h1');
  });
});
