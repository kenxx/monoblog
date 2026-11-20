import GithubSlugger from 'github-slugger';
import type { Element, ElementContent, Root } from 'hast';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import rehypeStringify from 'rehype-stringify';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';
import type { VFile } from 'vfile';
import { visit } from 'unist-util-visit';
import { remarkColor } from './markdown-color.js';
import { remarkHighlight } from './markdown-highlight.js';
import { readMetadata } from './markdown-metadata.js';

/**
 * 构建时 Markdown 渲染（JS 生态），第 4 步（阅读增强）完整实现。
 *
 * 管线：remarkParse -> remarkGfm -> remarkRehype -> 增强插件 -> stringify。
 * 全部增强都在构建时完成，公开站默认不带客户端 JS；只有含表格 / 代码块 /
 * 评论区的页面才会注入对应的极小渐进增强脚本（由 site.tsx 决定）。
 *
 * 增强一览：
 * - 表格：包 `<div class="table-scroll">`（横向滚动），th 加
 *   `data-sortable`（小脚本实现点击排序）与 scope="col"；
 * - Mermaid：```mermaid 代码块在构建期转内联 SVG（lib/mermaid-node.ts，
 *   Node 下跑 mermaid render）。渲染失败则保留原始代码块并记一条构建警告，
 *   不中断构建；
 * - 代码高亮：rehype-highlight 构建期出 spans（轻量、自带主题 CSS 在
 *   main.css 里手写，保持可维护）；代码块包 `.code-block` 容器，头部带
 *   语言标签 + 复制按钮（小脚本），超过 30 行的加折叠按钮；
 * - 外链（http/https）：自动加 rel="noopener"；
 * - 标题：生成 id 锚点，并收集目录（TOC）供文章页渲染。
 *
 * 注意：内容是作者本人写的单人博客，这里不做 HTML 清洗；
 * 如果将来开放访客可提交的富文本，渲染前必须加 rehype-sanitize。
 */

export interface TocEntry {
  level: number;
  id: string;
  text: string;
}

export interface RenderedMarkdown {
  html: string;
  toc: TocEntry[];
  hasTable: boolean;
  hasCode: boolean;
  hasMath: boolean;
  /** 是否出现过 mermaid 代码块 */
  hasMermaid: boolean;
  /** 是否有 mermaid 块渲染失败（已退化为原始代码块） */
  mermaidFailed: boolean;
  /** 构建警告（调用方汇总 console.warn，不中断构建） */
  warnings: string[];
}

interface FileData {
  toc: TocEntry[];
  hasTable: boolean;
  hasCode: boolean;
  hasMath: boolean;
  hasMermaid: boolean;
  mermaidFailed: boolean;
  warnings: string[];
}

function dataOf(file: VFile): FileData {
  let d = file.data.__monoblog as FileData | undefined;
  if (!d) {
    d = {
      toc: [],
      hasTable: false,
      hasCode: false,
      hasMath: false,
      hasMermaid: false,
      mermaidFailed: false,
      warnings: [],
    };
    file.data.__monoblog = d;
  }
  return d;
}

/* ---------- 小工具 ---------- */

function textContent(node: Element | ElementContent): string {
  if (node.type === 'text') return node.value;
  if (node.type === 'element') return node.children.map(textContent).join('');
  return '';
}

function classList(el: Element): string[] {
  const c = el.properties?.className;
  return Array.isArray(c) ? c.map(String) : [];
}

function hasClass(el: Element, name: string): boolean {
  return classList(el).includes(name);
}

function addClass(el: Element, name: string): void {
  el.properties = el.properties ?? {};
  const list = classList(el);
  if (!list.includes(name)) list.push(name);
  el.properties.className = list;
}

function codeLanguage(code: Element): string {
  const m = classList(code)
    .map((c) => c.match(/^language-(.+)$/))
    .find(Boolean);
  return m ? m[1] : '';
}

function rehypeDetectMath() {
  return (tree: Root, file: VFile) => {
    visit(tree, 'element', (node) => {
      if (hasClass(node, 'katex') || hasClass(node, 'katex-error')) dataOf(file).hasMath = true;
    });
  };
}

/* ---------- Mermaid：构建期转内联 SVG ---------- */

function rehypeMermaid() {
  return async (tree: Root, file: VFile) => {
    const d = dataOf(file);
    const targets: { pre: Element; source: string }[] = [];
    visit(tree, 'element', (node) => {
      if (node.tagName !== 'pre' || node.children.length !== 1) return;
      const code = node.children[0];
      if (code.type === 'element' && code.tagName === 'code' && hasClass(code, 'language-mermaid')) {
        targets.push({ pre: node, source: textContent(code).trim() });
      }
    });
    if (targets.length === 0) return;
    d.hasMermaid = true;

    let render: ((code: string) => Promise<string>) | null = null;
    try {
      render = (await import('./mermaid-node.js')).renderMermaidToSvg;
    } catch (e) {
      d.warnings.push(`mermaid 渲染器初始化失败，本次构建的 mermaid 块全部退化为代码块：${msg(e)}`);
      d.mermaidFailed = true;
    }

    for (const t of targets) {
      if (!render) {
        addClass(t.pre, 'mermaid-fallback');
        continue;
      }
      try {
        const svg = await render(t.source);
        t.pre.tagName = 'div';
        t.pre.properties = { className: ['mermaid-diagram'] };
        t.pre.children = [{ type: 'raw', value: svg }];
      } catch (e) {
        d.mermaidFailed = true;
        d.warnings.push(`mermaid 渲染失败，已退化为原始代码块：${msg(e)}`);
        addClass(t.pre, 'mermaid-fallback');
      }
    }
  };
}

function msg(e: unknown): string {
  const s = e instanceof Error ? e.message : String(e);
  return s.split('\n')[0].slice(0, 200);
}

/* ---------- 表格增强 ---------- */

function rehypeTableEnhance() {
  return (tree: Root, file: VFile) => {
    const d = dataOf(file);
    visit(tree, 'element', (node, index, parent) => {
      if (node.tagName !== 'table') return;
      d.hasTable = true;
      visit(node, 'element', (cell) => {
        if (cell.tagName === 'th') {
          cell.properties = { ...cell.properties, dataSortable: '', scope: 'col' };
        }
      });
      if (parent && typeof index === 'number') {
        const wrap: Element = {
          type: 'element',
          tagName: 'div',
          properties: { className: ['table-scroll'] },
          children: [node],
        };
        parent.children[index] = wrap;
      }
    });
  };
}

/* ---------- 代码块：容器 / 语言标签 / 复制 / 折叠 ---------- */

const FOLD_THRESHOLD_LINES = 30;

function rehypeCodeMeta() {
  return (tree: Root, file: VFile) => {
    const d = dataOf(file);
    visit(tree, 'element', (node, index, parent) => {
      if (node.tagName !== 'pre' || node.children.length !== 1) return;
      const code = node.children[0];
      if (code.type !== 'element' || code.tagName !== 'code') return;
      d.hasCode = true;

      const lang = codeLanguage(code) || 'text';
      const lines = textContent(code).replace(/\n$/, '').split('\n').length;
      const foldable = lines > FOLD_THRESHOLD_LINES;

      const copyBtn: Element = {
        type: 'element',
        tagName: 'button',
        properties: { type: 'button', className: ['code-copy'], dataCopy: '' },
        children: [{ type: 'text', value: '复制' }],
      };
      const actions: ElementContent[] = [];
      if (foldable) {
        actions.push({
          type: 'element',
          tagName: 'button',
          properties: {
            type: 'button',
            className: ['code-fold'],
            dataFold: '',
            ariaExpanded: 'true',
          },
          children: [{ type: 'text', value: '折叠' }],
        });
      }
      actions.push(copyBtn);

      const head: Element = {
        type: 'element',
        tagName: 'div',
        properties: { className: ['code-head'] },
        children: [
          {
            type: 'element',
            tagName: 'span',
            properties: { className: ['code-lang'] },
            children: [{ type: 'text', value: lang }],
          },
          {
            type: 'element',
            tagName: 'span',
            properties: { className: ['code-actions'] },
            children: actions,
          },
        ],
      };

      const block: Element = {
        type: 'element',
        tagName: 'div',
        properties: { className: ['code-block'], dataLines: String(lines) },
        children: [head, node],
      };
      if (parent && typeof index === 'number') {
        parent.children[index] = block;
      }
    });
  };
}

/* ---------- 标题锚点 + TOC ---------- */

function rehypeHeadings() {
  return (tree: Root, file: VFile) => {
    const d = dataOf(file);
    const slugger = new GithubSlugger();
    visit(tree, 'element', (node) => {
      if (!/^h[1-6]$/.test(node.tagName)) return;
      const text = textContent(node).trim().replace(/\s+/g, ' ');
      if (!text) return;
      const id = slugger.slug(text);
      node.properties = { ...node.properties, id };
      d.toc.push({ level: Number(node.tagName[1]), id, text });
    });
  };
}

/* ---------- 外链 rel ---------- */

function rehypeExternalLinks() {
  return (tree: Root) => {
    visit(tree, 'element', (node) => {
      if (node.tagName !== 'a') return;
      const href = node.properties?.href;
      if (typeof href === 'string' && /^https?:\/\//i.test(href)) {
        node.properties = { ...node.properties, rel: ['noopener'] };
      }
    });
  };
}

/* ---------- 主入口 ---------- */

/**
 * 渲染 Markdown 为 HTML 字符串（旧签名，保留给后台实时预览用）。
 * 需要 TOC / 构建标记时用 renderMarkdownFull。
 */
export async function renderMarkdown(md: string): Promise<string> {
  return (await renderMarkdownFull(md)).html;
}

/** 完整渲染：HTML + 目录 + 构建标记（表格 / 代码 / mermaid / 警告）。 */
export async function renderMarkdownFull(md: string): Promise<RenderedMarkdown> {
  const metadata = readMetadata(md);
  if (metadata.error) throw new Error(metadata.error);
  const file = await unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkMath)
    .use(remarkHighlight)
    .use(remarkColor)
    .use(remarkRehype, { allowDangerousHtml: true })
    // 公式变成 HTML + MathML 两份展示后不再适合提取标题文字。
    .use(rehypeHeadings)
    .use(rehypeKatex, { trust: false })
    .use(rehypeDetectMath)
    .use(rehypeMermaid)
    .use(rehypeHighlight, { plainText: ['mermaid', 'text', 'txt'] })
    .use(rehypeTableEnhance)
    .use(rehypeCodeMeta)
    .use(rehypeExternalLinks)
    .use(rehypeStringify, { allowDangerousHtml: true })
    .process(metadata.body);
  const d = dataOf(file);
  for (const message of file.messages) d.warnings.push(message.message);
  return {
    html: String(file),
    toc: d.toc,
    hasTable: d.hasTable,
    hasCode: d.hasCode,
    hasMath: d.hasMath,
    hasMermaid: d.hasMermaid,
    mermaidFailed: d.mermaidFailed,
    warnings: d.warnings,
  };
}
