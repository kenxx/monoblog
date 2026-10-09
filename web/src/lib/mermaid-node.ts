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

  // jsdom 未实现 getBBox（它是 SVGGraphicsElement 的方法），这里打运行时补丁。
  // transform 感知：容器元素的 bbox = 子元素 bbox 按各自 translate 位移后的并集，
  // 否则 mermaid 算出的 viewBox 只按文本宽度来，会把排好位置的节点裁掉。
  // 注意：mermaid 会对节点 label 强制 minWidth（默认 120），布局期量到的宽度
  // 必须和渲染期一致，否则节点会重叠——所以 node 元素直接按 minWidth 保底。
  function parseTranslate(transform: string | null): { x: number; y: number } {
    if (!transform) return { x: 0, y: 0 };
    const m = /translate\(\s*(-?[\d.]+)(?:\s*[,\s]\s*(-?[\d.]+))?\s*\)/.exec(transform);
    if (m) return { x: parseFloat(m[1]), y: m[2] !== undefined ? parseFloat(m[2]) : 0 };
    return { x: 0, y: 0 };
  }

  interface Box {
    x: number;
    y: number;
    width: number;
    height: number;
  }

  function unionBox(a: Box | null, b: Box): Box {
    if (!a) return b;
    const x1 = Math.min(a.x, b.x);
    const y1 = Math.min(a.y, b.y);
    const x2 = Math.max(a.x + a.width, b.x + b.width);
    const y2 = Math.max(a.y + a.height, b.y + b.height);
    return { x: x1, y: y1, width: Math.max(0, x2 - x1), height: Math.max(0, y2 - y1) };
  }

  function ownBox(el: Element): Box | null {
    const tag = el.tagName.toLowerCase();
    if (tag === 'text' || tag === 'tspan') {
      const fs = fontSizeOf(el);
      const t = visibleText(el).trim().replace(/\s+/g, ' ');
      if (!t) return null;
      // text 元素用 x/y 属性定位
      const x = parseFloat(el.getAttribute('x') || '0') || 0;
      const y = parseFloat(el.getAttribute('y') || '0') || 0;
      return { x, y: y - fs, width: textWidth(t, fs), height: fs * 1.25 };
    }
    if (tag === 'rect' || tag === 'image') {
      const w = parseFloat(el.getAttribute('width') || '0');
      const h = parseFloat(el.getAttribute('height') || '0');
      if (!(w > 0 && h > 0)) return null;
      return {
        x: parseFloat(el.getAttribute('x') || '0') || 0,
        y: parseFloat(el.getAttribute('y') || '0') || 0,
        width: w,
        height: h,
      };
    }
    if (tag === 'circle') {
      const r = parseFloat(el.getAttribute('r') || '0');
      if (!(r > 0)) return null;
      const cx = parseFloat(el.getAttribute('cx') || '0') || 0;
      const cy = parseFloat(el.getAttribute('cy') || '0') || 0;
      return { x: cx - r, y: cy - r, width: 2 * r, height: 2 * r };
    }
    if (tag === 'ellipse') {
      const rx = parseFloat(el.getAttribute('rx') || '0');
      const ry = parseFloat(el.getAttribute('ry') || '0');
      if (!(rx > 0 && ry > 0)) return null;
      const cx = parseFloat(el.getAttribute('cx') || '0') || 0;
      const cy = parseFloat(el.getAttribute('cy') || '0') || 0;
      return { x: cx - rx, y: cy - ry, width: 2 * rx, height: 2 * ry };
    }
    return null;
  }

  function computeBBox(el: Element): Box | null {
    let result = ownBox(el);
    for (let i = 0; i < el.children.length; i++) {
      const child = el.children[i];
      const ctag = child.tagName.toLowerCase();
      if (SKIP_TAGS.has(ctag)) continue;
      const cb = computeBBox(child);
      if (!cb) continue;
      const tr = parseTranslate(child.getAttribute('transform'));
      result = unionBox(result, {
        x: cb.x + tr.x,
        y: cb.y + tr.y,
        width: cb.width,
        height: cb.height,
      });
    }
    return result;
  }

  (window.SVGElement.prototype as unknown as Record<string, unknown>)['getBBox'] =
    function (this: Element) {
      const cls = (this.getAttribute?.('class') ?? '').split(/\s+/);
      let box = computeBBox(this);
      if (!box) {
        // 兜底：纯文本启发式（保持旧行为）
        const fs = fontSizeOf(this);
        const t = visibleText(this).trim().replace(/\s+/g, ' ');
        box = { x: 0, y: 0, width: Math.max(10, textWidth(t, fs)), height: fs * 1.25 };
      }
      if (cls.includes('node')) {
        box.width = Math.max(box.width, 120);
      }
      const { x, y, width, height } = box;
      // getBBox 按规范返回完整 DOMRect 形状，缺字段会导致调用方取到 undefined
      const rect = { x, y, width, height, top: y, left: x, bottom: y + height, right: x + width };
      return { ...rect, toJSON: () => ({ ...rect }) };
    };

  // getComputedTextLength：mermaid 用它量 SVG <text> 宽度。
  // jsdom 没有 SVGTextContentElement，直接装到 SVGElement.prototype 上。
  (
    window.SVGElement.prototype as unknown as Record<string, unknown>
  )['getComputedTextLength'] = function (this: Element) {
    return textWidth(visibleText(this).trim(), fontSizeOf(this));
  };

  /* ---------- getBoundingClientRect：mermaid 量 HTML label（foreignObject
   * 内的 div）用它，jsdom 默认返回全 0 会导致节点塌成一条线。
   * 策略：默认实现量出 0 尺寸但元素内有可见文本时，用启发式补上。 */
  const origGBCR = window.Element.prototype.getBoundingClientRect;
  (window.Element.prototype as unknown as Record<string, unknown>)['getBoundingClientRect'] =
    function (this: Element) {
      const r = origGBCR.call(this);
      if (r.width !== 0 || r.height !== 0) return r;
      const fs = fontSizeOf(this);
      const t = visibleText(this).trim().replace(/\s+/g, ' ');
      if (!t) return r;
      const width = Math.max(10, textWidth(t, fs));
      const height = fs * 1.25;
      const rect = {
        x: r.x,
        y: r.y,
        width,
        height,
        top: r.top,
        left: r.left,
        bottom: r.top + height,
        right: r.left + width,
      };
      return { ...rect, toJSON: () => ({ ...rect }) } as unknown as DOMRect;
    };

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
  mermaidModule.default.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    // 构建期（jsdom）下 HTML label 的尺寸量不准（getBoundingClientRect 恒为 0），
    // 改用 SVG text，走我们打过启发式补丁的 getBBox/getComputedTextLength。
    htmlLabels: false,
  });
  return mermaidModule.default;
}

/** 把 mermaid 源码渲染为内联 SVG 字符串；语法错误时抛错。 */
export async function renderMermaidToSvg(code: string): Promise<string> {
  if (!ready) ready = init();
  const mermaid = await ready;
  counter += 1;
  const id = `monoblog-mermaid-${counter}`;
  try {
    return (await mermaid.render(id, code)).svg;
  } finally {
    document.getElementById(`d${id}`)?.remove();
  }
}
