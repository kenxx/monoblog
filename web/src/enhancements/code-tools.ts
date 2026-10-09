/**
 * 代码块工具（渐进增强）。
 *
 * 只在含代码块的页面注入（构建时决定，见 site.tsx）。
 * - [data-copy]：复制代码到剪贴板，按钮短暂显示“已复制”；
 * - [data-fold]：折叠 / 展开超过 30 行的代码块（CSS 控制 max-height）。
 * 无 JS 时代码块照常展示，仅无复制 / 折叠按钮功能。
 */

export {}; // 模块标记：避免顶层函数污染全局作用域

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // clipboard API 不可用时（如非安全上下文）走 execCommand 兜底
    const ta = document.createElement('textarea');
    const focused = document.activeElement;
    try {
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      ta.remove();
      if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
    }
  }
}

function codeTextOf(block: Element): string {
  const code = block.querySelector('pre code');
  return code ? (code.textContent ?? '') : '';
}

function initCopy(): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>('button[data-copy]')) {
    if (btn.dataset.copyInitialized) continue;
    btn.dataset.copyInitialized = 'true';
    btn.addEventListener('click', async () => {
      const block = btn.closest('.code-block');
      if (!block) return;
      const original = btn.textContent;
      btn.disabled = true;
      const ok = await copyText(codeTextOf(block));
      btn.textContent = ok ? '已复制' : '复制失败';
      setTimeout(() => {
        btn.textContent = original;
        btn.disabled = false;
      }, 1500);
    });
  }
}

function initFold(): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>('button[data-fold]')) {
    if (btn.dataset.foldInitialized) continue;
    btn.dataset.foldInitialized = 'true';
    btn.addEventListener('click', () => {
      const block = btn.closest('.code-block');
      if (!block) return;
      const collapsed = block.classList.toggle('code-collapsed');
      btn.textContent = collapsed ? '展开' : '折叠';
      btn.setAttribute('aria-expanded', String(!collapsed));
    });
  }
}

function init(): void {
  initCopy();
  initFold();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
}
