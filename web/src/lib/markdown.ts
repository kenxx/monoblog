import rehypeStringify from 'rehype-stringify';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';

/**
 * 构建时 Markdown 渲染（JS 生态）。
 *
 * v1 只做：标准 Markdown + GFM（表格 / 任务列表 / 删除线）。
 * 输出的 HTML 在预渲染时经 React 的 dangerouslySetInnerHTML 注入，
 * 外层包 `prose`（见 PostPage.tsx + @tailwindcss/typography）。
 *
 * == 第 4 步（阅读增强）的扩展点 ==
 * 在下面的 processor 链里按顺序加插件即可，不用改调用方：
 * - 表格增强：remarkRehype 之后加一个 rehype 插件，给 <table> 包
 *   `<div class="table-scroll">` 容器、给 th 加排序属性（样式在 main.css 里配）。
 * - Mermaid：加 remark 插件识别 ```mermaid 代码块，转为
 *   `<pre class="mermaid">…</pre>`，再决定构建期转 SVG 还是前端渲染。
 * - 代码高亮：加 rehype-highlight（构建期直接出带 class 的 spans，
 *   配一段 highlight.js 的 CSS 主题即可），长代码折叠另加小插件。
 *
 * 注意：内容是作者本人写的单人博客，这里不做 HTML 清洗；
 * 如果将来开放访客可提交的富文本，渲染前必须加 rehype-sanitize。
 */
export async function renderMarkdown(md: string): Promise<string> {
  const file = await unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeStringify, { allowDangerousHtml: true })
    .process(md);
  return String(file);
}
