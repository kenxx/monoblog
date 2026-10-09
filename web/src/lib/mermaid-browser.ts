/** 后台预览使用真实浏览器 DOM；Vite 将构建期 Node 渲染器替换为此入口。 */
import mermaid from 'mermaid';

mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', htmlLabels: false });

let counter = 0;

export async function renderMermaidToSvg(code: string): Promise<string> {
  const id = `monoblog-preview-${++counter}`;
  try {
    return (await mermaid.render(id, code)).svg;
  } finally {
    // 语法错误时 Mermaid 留下的错误图不应污染编辑器页面。
    document.getElementById(`d${id}`)?.remove();
  }
}
