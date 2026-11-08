import katex from 'katex';

export interface RenderedMath {
  html: string;
  error?: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** 编辑器预览与发布使用相同的安全选项，公式不会启用 HTML 或不安全链接。 */
export function renderMath(latex: string, display = false): RenderedMath {
  try {
    return { html: katex.renderToString(latex, { displayMode: display, trust: false, throwOnError: true }) };
  } catch (error) {
    const tag = display ? 'div' : 'span';
    return {
      html: `<${tag} class="math-error">${escapeHtml(latex)}</${tag}>`,
      error: error instanceof Error ? error.message : '公式无法渲染',
    };
  }
}
