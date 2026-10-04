/**
 * 构建期 Mermaid 渲染（Node 下跑 mermaid 的 render）。
 *
 * mermaid 是为浏览器写的，直接在 Node 里跑需要补几样东西：
 * 1. DOM 环境 —— 用 jsdom 提供 document / window / SVGElement 等；
 * 2. CSSStyleSheet —— jsdom 没有实现，用最小桩代替（mermaid 只用它来
 *    挂载主题样式，不影响 SVG 输出本身）；
 * 3. SVG 文本度量 —— jsdom 的 getBBox 未实现，按字符启发式估算
 *    （CJK 按 1em、拉丁按 0.55em），版式足够规整；
 *    注意要跳过 <svg> 内的 <style>（mermaid 会把主题 CSS 内联进去，
 *    不跳过会导致 viewBox 爆到几十万像素）；
 * 4. DOMPurify —— mermaid 内部 `import DOMPurify from 'dompurify'`
 *    拿到的是工厂函数，把绑定好 window 的实例方法挂到同一个函数对象上。
 *
 * 初始化是懒式的：首次调用 renderMermaidToSvg 时才搭环境并 import
 * mermaid（约 1s），不含 mermaid 代码块的文章完全不受影响。
 * 渲染失败（语法错误等）时 render() 会抛错，调用方负责捕获并退化。
 */
import { JSDOM } from 'jsdom';

interface MermaidApi {
  render(id: string, text: string): Promise<{ svg: string }>;
}

let ready: Promise<MermaidApi> | null = null;
let counter = 0;

async function init(): Promise<MermaidApi> {
  const G = globalThis as Record<string, unknown>;
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
    pretendToBeVisual: true,
  });
  const { window } = dom;

  /* ---------- 文本度量 ---------- */
  const SKIP_TAGS = new Set(['style', 'defs', 'title', 'desc', 'metadata', 'script', 'marker']);

  function visibleText(el: Element): string {
    let out = '';
    const walk = (node: Node): void => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          out += child.nodeValue ?? '';
        } else if (
          child.nodeType === 1 &&
          !SKIP_TAGS.has((child as Element).tagName.toLowerCase())
        ) {
          walk(child);
        }
      }
    };
    walk(el);
    return out;
  }

  function fontSizeOf(el: Element): number {
    try {
      const attr = el.getAttribute('font-size');
      if (attr) return parseFloat(attr);
      const cs = window.getComputedStyle(el);
      if (cs && cs.fontSize) return parseFloat(cs.fontSize);
    } catch {
      /* ignore */
    }
    return 16;
  }

  function textWidth(text: string, fontSize: number): number {
    let w = 0;
    for (const ch of text) {
      w += (ch.codePointAt(0) ?? 0) > 0x2e7f ? fontSize : fontSize * 0.55;
    }
    return w;
  }

  // jsdom 未实现 getBBox（它是 SVGGraphicsElement 的方法），这里打运行时补丁
  (window.SVGElement.prototype as unknown as Record<string, unknown>)['getBBox'] =
    function (this: Element) {
      const fs = fontSizeOf(this);
      const t = visibleText(this).trim().replace(/\s+/g, ' ');
      return { x: 0, y: 0, width: Math.max(10, textWidth(t, fs)), height: fs * 1.25 };
    };

  const textContentProto = (
    window as unknown as { SVGTextContentElement?: { prototype: Record<string, unknown> } }
  ).SVGTextContentElement?.prototype;
  if (textContentProto) {
    textContentProto['getComputedTextLength'] = function (this: Element) {
      return textWidth(visibleText(this).trim(), fontSizeOf(this));
    };
  }

  /* ---------- 全局环境 ---------- */
  G['window'] = window;
  G['document'] = window.document;
  G['Element'] = window.Element;
  G['HTMLElement'] = window.HTMLElement;
  G['SVGElement'] = window.SVGElement;
  G['SVGSVGElement'] = window.SVGSVGElement;
  G['Node'] = window.Node;
  G['getComputedStyle'] = window.getComputedStyle.bind(window);
  G['requestAnimationFrame'] = (cb: (...args: unknown[]) => void) => setTimeout(cb, 0);
  G['DOMParser'] = window.DOMParser;
  G['XMLSerializer'] = window.XMLSerializer;

  class FakeCSSStyleSheet {
    cssRules: string[] = [];
    replaceSync(css: string): this {
      this.cssRules = [css];
      return this;
    }
    async replace(css: string): Promise<this> {
      this.cssRules = [css];
      return this;
    }
    insertRule(rule: string, index = 0): number {
      this.cssRules.splice(index, 0, rule);
      return index;
    }
    deleteRule(index: number): void {
      this.cssRules.splice(index, 1);
    }
  }
  G['CSSStyleSheet'] = FakeCSSStyleSheet as unknown as typeof CSSStyleSheet;
  if (!('adoptedStyleSheets' in window.document)) {
    Object.defineProperty(window.document, 'adoptedStyleSheets', {
      value: [],
      writable: true,
      configurable: true,
    });
  }

  /* ---------- DOMPurify：把实例方法挂到工厂函数上 ----------
   * 必须在 import('mermaid') 之前完成，因为 mermaid 内部会 import
   * 同一个 'dompurify' 模块（Node ESM 缓存保证是同一个函数对象）。 */
  const purifyModule = (await import('dompurify')) as unknown as {
    default: Record<string, unknown> & ((w: unknown) => Record<string, unknown>);
  };
  const purifyFactory = purifyModule.default;
  const purify = purifyFactory(window);
  for (const key of [
    'sanitize',
    'addHook',
    'removeHook',
    'removeHooks',
    'removeAllHooks',
    'setConfig',
    'clearConfig',
    'isSupported',
  ]) {
    const fn = purify[key];
    if (typeof fn === 'function')
      purifyFactory[key] = (fn as (...a: unknown[]) => unknown).bind(purify);
  }

  /* ---------- mermaid（动态 import，保证环境先就绪） ---------- */
  const mermaidModule = (await import('mermaid')) as unknown as {
    default: MermaidApi & { initialize: (config: Record<string, unknown>) => void };
  };
  mermaidModule.default.initialize({ startOnLoad: false, securityLevel: 'loose' });
  return mermaidModule.default;
}

/** 把 mermaid 源码渲染为内联 SVG 字符串；语法错误时抛错。 */
export async function renderMermaidToSvg(code: string): Promise<string> {
  if (!ready) ready = init();
  const mermaid = await ready;
  counter += 1;
  const { svg } = await mermaid.render(`monoblog-mermaid-${counter}`, code);
  return svg;
}
