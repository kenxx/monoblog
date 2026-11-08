import { JSDOM } from 'jsdom';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkStringify from 'remark-stringify';
import { unified } from 'unified';
import { describe, expect, it } from 'vitest';
import { normalizeColor, remarkColor } from './markdown-color.js';
import { renderMath } from './markdown-math.js';
import { renderMarkdownFull } from './markdown.js';

describe('自有 Markdown 发布语法', () => {
  it('元信息不会进入正文、TOC 或标题，正文仍按 Markdown 渲染', async () => {
    const md =
      '<metadata>\ntitle: hidden title\nsummary: |\n  SECRET SUMMARY\ncover: /secret.png\nunknown: "<img src=/metadata-only.png>"\n</metadata>\n# Visible\n\n正文';
    const rendered = await renderMarkdownFull(md);
    expect(rendered.html).toContain('正文');
    expect(rendered.html).not.toMatch(/metadata|SECRET|hidden title|secret\.png/);
    expect(rendered.toc).toEqual([{ level: 1, id: 'visible', text: 'Visible' }]);
  });

  it('非法元信息阻止发布而不是默默泄露正文', async () => {
    await expect(renderMarkdownFull('<metadata>\ntitle: a\ntitle: b\n</metadata>\nbody')).rejects.toThrow('YAML');
  });

  it('颜色支持粗体、链接、嵌套与安全 CSS 值', async () => {
    const rendered = await renderMarkdownFull(
      '<color=red>**红色** [链接](/safe/) <color=#09a>内层</color></color>\n\n<color=rgba(1, 2, 3, 0.5)>半透明</color>',
    );
    const fragment = JSDOM.fragment(rendered.html);
    expect(fragment.querySelector('span[style="color:red"] strong')?.textContent).toBe('红色');
    expect(fragment.querySelector('span[style="color:red"] a')?.getAttribute('href')).toBe('/safe/');
    expect(fragment.querySelector('span[style="color:#09a"]')?.textContent).toBe('内层');
    expect(fragment.querySelector('span[style="color:rgba(1, 2, 3, 0.5)"]')?.textContent).toBe('半透明');
  });

  it('颜色与标准 inline Markdown 可共享往返序列化', async () => {
    const source = '<color=red>**bold** and *italic* [link](/safe)</color>';
    const result = String(
      await unified().use(remarkParse).use(remarkGfm).use(remarkColor).use(remarkStringify).process(source),
    );
    expect(result.trim()).toBe(source);
    expect((await renderMarkdownFull(result)).html).toContain('style="color:red"');
  });

  it.each([
    'red;position:fixed',
    'url(javascript:alert(1))',
    'var(--evil)',
    'rgb(256, 0, 0)',
    'rgba(0, 0, 0, 2)',
    '#12345',
    'red\nbackground:blue',
  ])('拒绝不安全或非法颜色 %s', (color) => {
    expect(normalizeColor(color)).toBeNull();
  });

  it('非法颜色和未闭合标记保留文字，不能引入 CSS', async () => {
    const rendered = await renderMarkdownFull(
      '<color=red;background:url(javascript:alert(1))>safe</color>\n\n<color=red>unclosed',
    );
    const fragment = JSDOM.fragment(rendered.html);
    expect(fragment.querySelector('[style]')).toBeNull();
    expect(fragment.textContent).toContain('<color=red;background:url(javascript:alert(1))>safe</color>');
    expect(fragment.textContent).toContain('<color=red>unclosed');
    expect(rendered.warnings).toContain('不支持的文字颜色，已保留原始文字');
  });

  it('颜色、metadata 和数学示例在代码中保持原文字', async () => {
    const rendered = await renderMarkdownFull(
      '`<color=red>x</color>` `$x^2$`\n\n```text\n<metadata>\ntitle: example\n</metadata>\n<color=red>x</color>\n$$x^2$$\n```',
    );
    const fragment = JSDOM.fragment(rendered.html);
    expect(fragment.querySelector('span[style]')).toBeNull();
    expect(fragment.querySelector('.katex')).toBeNull();
    expect(fragment.querySelector('pre')?.textContent).toContain('<metadata>');
    expect(fragment.querySelector('pre')?.textContent).toContain('<color=red>x</color>');
  });

  it('反斜杠转义颜色标签保留字面文字', async () => {
    const rendered = await renderMarkdownFull('\\<color=red>plain</color>');
    expect(JSDOM.fragment(rendered.html).querySelector('[style]')).toBeNull();
  });

  it('字符引用示例不抢占同一段后续真实颜色标签', async () => {
    const rendered = await renderMarkdownFull('&lt;color=red>example <color=red>real</color>');
    const fragment = JSDOM.fragment(rendered.html);
    expect(fragment.textContent).toContain('<color=red>example ');
    expect(fragment.querySelector('span[style="color:red"]')?.textContent).toBe('real');
  });

  it('行内和独立公式生成静态 HTML 与 MathML，不需要脚本', async () => {
    const rendered = await renderMarkdownFull('inline $x^2 + y^2$\n\n$$\n\\frac{a}{b}\n$$');
    const fragment = JSDOM.fragment(rendered.html);
    expect(fragment.querySelectorAll('.katex')).toHaveLength(2);
    expect(fragment.querySelectorAll('math')).toHaveLength(2);
    expect(fragment.querySelector('.katex-display')).not.toBeNull();
    expect(fragment.querySelector('script')).toBeNull();
    expect(rendered.hasCode).toBe(false);
  });

  it('公式标题的目录文字只保留一份公式，不重复 HTML 和 MathML', async () => {
    const rendered = await renderMarkdownFull('# Energy $E=mc^2$');
    expect(rendered.toc).toEqual([{ level: 1, id: 'energy-emc2', text: 'Energy E=mc^2' }]);
    expect(rendered.html).toContain('class="katex"');
  });

  it('用户元信息、颜色、公式和代码示例可在同一文章中发布', async () => {
    const rendered = await renderMarkdownFull(
      '<metadata>\ntitle: 笔记\nslug: bi-ji\nsummary: |\n  简短摘要\ncategory: #notes\ntags: math, code\ncustom: preserved\n</metadata>\n\n# 正文\n\n<color=rgb(30, 40, 50)>**重要** $x^2$</color>\n\n```text\n<color=red>示例</color>\n```',
    );
    const fragment = JSDOM.fragment(rendered.html);
    const colored = fragment.querySelector('span[style="color:rgb(30, 40, 50)"]');
    expect(colored?.querySelector('strong')?.textContent).toBe('重要');
    expect(colored?.querySelector('.katex')).not.toBeNull();
    expect(fragment.querySelector('pre')?.textContent).toContain('<color=red>示例</color>');
    expect(rendered.html).not.toMatch(/简短摘要|preserved|#notes|<metadata>/);
  });

  it('非法公式保留可读原文并报告警告', async () => {
    const rendered = await renderMarkdownFull('$\\notARealCommand{<unsafe>}$');
    const fragment = JSDOM.fragment(rendered.html);
    expect(fragment.querySelector('annotation')?.textContent).toContain('\\notARealCommand{<unsafe>}');
    expect(fragment.textContent).toContain('\\notARealCommand');
    expect(fragment.querySelector('unsafe')).toBeNull();
    expect(rendered.warnings.length).toBeGreaterThan(0);
    const preview = renderMath('\\notARealCommand{<unsafe>}');
    expect(preview.error).toBeTruthy();
    expect(preview.html).toContain('&lt;unsafe&gt;');
  });

  it('公式不允许不安全链接和作者提供的 HTML 样式', async () => {
    const rendered = await renderMarkdownFull(
      '$\\href{javascript:alert(1)}{x}$\n\n$\\htmlStyle{background:url(javascript:alert(1))}{x}$',
    );
    const fragment = JSDOM.fragment(rendered.html);
    expect(fragment.querySelector('a')).toBeNull();
    expect(rendered.html).not.toContain('style="background:');
    expect(renderMath('\\href{javascript:alert(1)}{x}').html).not.toContain('href="javascript:');
  });
});
