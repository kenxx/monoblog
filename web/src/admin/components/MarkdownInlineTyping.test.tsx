// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkdownEditor } from './MarkdownEditor';
import { readMetadata } from '../../lib/markdown-metadata';

vi.mock('../../lib/markdown', () => ({ renderMarkdown: async () => '' }));
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] });
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: () => new DOMRect(20, 20, 1, 20),
  });
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.restoreAllMocks();
});
function Controlled({ initial = '', disabled = false }: { initial?: string; disabled?: boolean }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <MarkdownEditor value={value} onChange={setValue} disabled={disabled} />
      <output>{value}</output>
    </>
  );
}
function editor() {
  return document.querySelector<HTMLElement>('[aria-label="所见即所得正文"]')!;
}
function output() {
  return document.querySelector('output')!.textContent!;
}
function button(label: string) {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.getAttribute('aria-label') === label || item.textContent === label,
  )!;
}
async function mount(initial = '') {
  await act(() => root.render(<Controlled initial={initial} />));
  await act(() => editor().focus());
}

/** Browser contenteditable edits arrive through native DOM mutations and input events. */
async function input(text: string, isComposing = false) {
  await act(async () => {
    const target = editor();
    const before = new InputEvent('beforeinput', {
      inputType: 'insertText',
      data: text,
      isComposing,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(before);
    if (!before.defaultPrevented) {
      const selection = window.getSelection()!;
      const range = selection.getRangeAt(0);
      range.deleteContents();
      const node = document.createTextNode(text);
      range.insertNode(node);
      range.setStartAfter(node);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
      target.dispatchEvent(
        new InputEvent('input', { inputType: 'insertText', data: text, isComposing, bubbles: true }),
      );
      document.dispatchEvent(new Event('selectionchange'));
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
}
async function type(text: string) {
  for (const char of text) await input(char);
}
async function paste(text: string) {
  await act(() => {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: { files: [], getData: (format: string) => (format === 'text/plain' ? text : '') },
    });
    editor().dispatchEvent(event);
  });
}
async function click(label: string) {
  await act(() => button(label).click());
}

describe('所见即所得的行内空格确认', () => {
  const shortcuts = [
    ['*text*', 'em', 'text'],
    ['_text_', 'em', 'text'],
    ['**text**', 'strong', 'text'],
    ['__text__', 'strong', 'text'],
    ['***text***', 'strong em,em strong', 'text'],
    ['~~text~~', 'del', 'text'],
    ['~text~', 'del', 'text'],
    ['-text-', 'del', 'text'],
    ['--text--', 'del', 'text'],
    ['==text==', 'mark', 'text'],
    ['`two words`', 'code', 'two words'],
    ['``a`b``', 'code', 'a`b'],
    ['[text](/post/)', 'a[href="/post/"]', 'text'],
    ['<https://example.com>', 'a[href="https://example.com"]', 'https://example.com'],
    ['<writer@example.com>', 'a[href="mailto:writer@example.com"]', 'writer@example.com'],
    ['![photo](/uploads/test.png)', 'img[data-editor-src="/uploads/test.png"]', ''],
    ['$x^2$', '.editor-math .katex', null],
    ['<color=red>text</color>', '[data-editor-color="red"]', 'text'],
  ] as const;

  it.each(
    shortcuts.flatMap(([expression, selector, text]) =>
      [' ', '\u00a0'].map((space) => ({ expression, selector, text, space })),
    ),
  )('$expression 使用确认空格 $space，后续普通字与模式往返保持正确', async ({ expression, selector, text, space }) => {
    await mount();
    await type(expression);
    expect(editor().querySelector(selector)).toBeNull();
    expect(editor().textContent).toBe(expression);
    await type(space);
    const formatted = editor().querySelector(selector);
    expect(formatted).not.toBeNull();
    if (text !== null) expect(formatted!.textContent).toBe(text);
    const content = formatted!.textContent;
    await type('plain');
    expect(editor().querySelector(selector)!.textContent).toBe(content);
    const tail = editor().querySelector('p')!.lastChild!;
    expect(tail.nodeType).toBe(Node.TEXT_NODE);
    expect(tail.textContent).toBe(space + 'plain');
    const saved = output();
    await click('源码');
    expect(document.querySelector<HTMLTextAreaElement>('[aria-label="Markdown 源码"]')!.value).toBe(saved);
    await click('所见即所得');
    expect(editor().querySelector(selector)).not.toBeNull();
    expect(output()).toBe(saved);
  });

  it('逐字输入用户示例，无需回车就显示代码、斜体、单横线删除线，后续普通字不延续格式', async () => {
    await mount();
    await type('test `test` *test* -test-\u00a0后面');
    expect(editor().querySelector('code')?.textContent).toBe('test');
    expect(editor().querySelector('em')?.textContent).toBe('test');
    expect(editor().querySelector('del')?.textContent).toBe('test');
    expect(editor().textContent).toBe('test test test test\u00a0后面');
    expect(editor().querySelectorAll('code,em,del')).toHaveLength(3);
    expect(readMetadata(output()).body).toContain('`test`');
    expect(readMetadata(output()).body).toContain('~~test~~');
  });

  it('不把双星号的第一个关闭星号提前变成斜体', async () => {
    await mount();
    await type('**bold*');
    expect(editor().querySelector('em,strong')).toBeNull();
    expect(editor().textContent).toBe('**bold*');
    await type('*');
    expect(editor().querySelector('em,strong')).toBeNull();
    await type(' ');
    expect(editor().querySelector('strong')?.textContent).toBe('bold');
    expect(editor().querySelector('em')).toBeNull();
    await type('plain');
    expect(editor().querySelector('strong')?.textContent).toBe('bold');
    expect(editor().textContent).toBe('bold plain');
  });

  it('整行粘贴同样即时生效，保留 metadata，并可切换源码往返', async () => {
    const prefix = '<metadata>\ntitle: keep\ncustom: value # retain\n</metadata>\n\n';
    await mount(prefix);
    await paste('test `test` *test* -test-\u00a0');
    expect(editor().querySelectorAll('code,em,del')).toHaveLength(3);
    const saved = output();
    expect(saved.startsWith(prefix)).toBe(true);
    await click('源码');
    expect(document.querySelector<HTMLTextAreaElement>('[aria-label="Markdown 源码"]')!.value).toBe(saved);
    await click('所见即所得');
    expect(editor().querySelectorAll('code,em,del')).toHaveLength(3);
    expect(output()).toBe(saved);
  });

  it('在一段中间闭合格式时，后面的文字和光标位置都保留', async () => {
    await mount('before  after');
    await act(() => {
      const text = editor().querySelector('p')!.firstChild!;
      const range = document.createRange();
      range.setStart(text, 7);
      range.collapse(true);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    });
    await type('*middle* ');
    expect(editor().querySelector('em')?.textContent).toBe('middle');
    await type('plain');
    expect(editor().textContent).toBe('before middle plain after');
    expect(editor().querySelector('em')?.textContent).toBe('middle');
  });

  it.each([
    ['*format*', 'em'],
    ['**format**', 'strong'],
    ['~~format~~', 'del'],
    ['==format==', 'mark'],
    ['`format`', 'code'],
    ['<color=red>format</color>', '[data-editor-color="red"]'],
    ['[format](/post/)', 'a'],
  ])('%s 转换后将光标放回格式末尾，右箭头退出后继续普通输入', async (expression, selector) => {
    await mount();
    await type(expression + ' ');
    await act(async () => {
      const formatted = editor().querySelector(selector)!;
      const text = formatted.lastChild!;
      const range = document.createRange();
      range.setStart(text, text.textContent!.length);
      range.collapse(true);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    const saved = output();
    await act(() =>
      editor().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })),
    );
    expect(output()).toBe(saved);
    await type('plain');
    expect(editor().querySelector(selector)?.textContent).toBe('format');
    expect(editor().textContent).toBe('formatplain ');
    expect(editor().querySelector('p')!.lastChild!.nodeType).toBe(Node.TEXT_NODE);
    expect(editor().querySelector('p')!.lastChild!.textContent).toBe('plain ');
  });

  it('撤销只撤销转换并恢复完整符号，重做恢复格式，回车正常换行', async () => {
    await mount();
    await type('`code` ');
    expect(editor().querySelector('code')?.textContent).toBe('code');
    await click('撤销');
    expect(editor().textContent).toBe('`code` ');
    expect(editor().querySelector('code')).toBeNull();
    await click('重做');
    expect(editor().querySelector('code')?.textContent).toBe('code');
    await act(() =>
      editor().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })),
    );
    expect(editor().querySelectorAll('p')).toHaveLength(2);
    await type('plain');
    expect(editor().querySelector('p:last-child')?.textContent).toBe('plain');
    expect(editor().querySelectorAll('code')).toHaveLength(1);
  });

  it('中文输入法组合与提交不提前转换，输入空格后同步富文本与源码', async () => {
    await mount();
    await act(() => editor().dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
    await input('*中文*', true);
    expect(editor().querySelector('em')).toBeNull();
    expect(editor().textContent).toBe('*中文*');
    await act(async () => {
      editor().dispatchEvent(new CompositionEvent('compositionend', { data: '*中文*', bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(editor().querySelector('em')).toBeNull();
    await type(' ');
    expect(editor().querySelector('em')?.textContent).toBe('中文');
    expect(output()).toContain('*中文*');
    await type('后续');
    expect(editor().querySelector('em')?.textContent).toBe('中文');
    expect(editor().textContent).toBe('中文 后续');
  });

  it('正常输入不会重新格式化载入的转义字面内容', async () => {
    await mount('\\*literal\\* and \\`code\\`');
    await type('new ');
    expect(editor().textContent).toBe('new *literal* and `code`');
    expect(editor().querySelector('code,em')).toBeNull();
  });

  it('代码块内保留行内符号，不转换内容', async () => {
    await mount('```txt\nexisting\n```');
    await type('*italic* `code` -strike-');
    expect(editor().querySelector('pre')?.textContent).toContain('*italic* `code` -strike-');
    expect(editor().querySelector('em,del')).toBeNull();
    expect(editor().querySelectorAll('code')).toHaveLength(1);
  });

  it('支持下划线别名、嵌套粗斜体、高亮、标准删除线和多反引号代码', async () => {
    await mount();
    await type('_italic_ __bold__ ***both*** ~~deleted~~ ==highlight== ``a`b`` ');
    expect([...editor().querySelectorAll('em')].map((node) => node.textContent)).toEqual(['italic', 'both']);
    expect([...editor().querySelectorAll('strong')].map((node) => node.textContent)).toEqual(['bold', 'both']);
    expect(editor().querySelector('del')?.textContent).toBe('deleted');
    expect(editor().querySelector('mark')?.textContent).toBe('highlight');
    expect(editor().querySelector('code')?.textContent).toBe('a`b');
    expect(editor().textContent).toBe('italic bold both deleted highlight a`b ');
  });

  it('链接闭合后输入空格成为真实链接，标签内已有加粗保留，后续文字不继承链接', async () => {
    await mount();
    await type('[**linked**](https://example.com "title") plain');
    const link = editor().querySelector('a');
    expect(link?.getAttribute('href')).toBe('https://example.com');
    expect(link?.getAttribute('title')).toBe('title');
    expect(editor().querySelector('strong')?.textContent).toBe('linked');
    expect(link?.textContent).toBe('linked');
    expect(editor().textContent).toBe('linked plain');
    expect(output()).toContain('[**linked**](https://example.com "title")');
  });

  it('图片语法闭合后输入空格成为图片，并保留地址、说明和标题', async () => {
    await mount();
    await type('![photo](/uploads/test.png "caption") plain');
    const image = editor().querySelector('img[data-editor-src]');
    expect(image?.getAttribute('data-editor-src')).toBe('/uploads/test.png');
    expect(image?.getAttribute('src')).toBe('/uploads/test.png');
    expect(image?.getAttribute('alt')).toBe('photo');
    expect(image?.getAttribute('title')).toBe('caption');
    expect(editor().textContent).toBe(' plain');
    expect(output()).toContain('![photo](/uploads/test.png "caption")');
  });

  it('行内公式闭合后输入空格渲染为可编辑公式，后续普通文字仍能输入', async () => {
    await mount();
    await type('$x^2$ plain');
    expect(editor().querySelector('.editor-math .katex')).not.toBeNull();
    expect(editor().querySelector('.editor-math')?.getAttribute('role')).toBe('button');
    expect(output()).toBe('$x^2$ plain');
    expect(editor().textContent).toContain(' plain');
  });

  it('行内公式和多反引号代码内部的星号、横线与高亮保持字面', async () => {
    await mount();
    await type('$a*b*c$ ``*literal* `tick` ==raw== -raw- $a+b$ [link](/a/) <color=red>literal</color>`` ');
    expect(output()).toContain('$a*b*c$');
    expect(editor().querySelector('code')?.textContent).toBe(
      '*literal* `tick` ==raw== -raw- $a+b$ [link](/a/) <color=red>literal</color>',
    );
    expect(editor().querySelector('em,strong,mark,del,a,[data-editor-color]')).toBeNull();
    expect(editor().querySelectorAll('.editor-math')).toHaveLength(1);
  });

  it('自有颜色语法闭合后输入空格应用颜色并保留内部斜体', async () => {
    await mount();
    await type('<color=red>*red*</color> plain');
    const colored = editor().querySelector('[data-editor-color="red"]');
    expect(colored?.textContent).toBe('red');
    expect(editor().querySelector('em')?.textContent).toBe('red');
    expect(editor().textContent).toBe('red plain');
    expect(output()).toContain('<color=red>');
    expect(output()).toContain('</color> plain');
  });

  it('尖括号自动链接和整行粘贴的链接、图片、公式、颜色均可识别', async () => {
    await mount();
    await type('<https://example.com> <writer@example.com> ');
    expect(editor().querySelector('a')?.getAttribute('href')).toBe('https://example.com');
    expect(editor().querySelector('a[href="mailto:writer@example.com"]')?.textContent).toBe('writer@example.com');
    await paste('[link](/post/) ![image](/uploads/image.webp) $a+b$ <color=blue>blue</color>');
    expect(editor().querySelectorAll('a')).toHaveLength(3);
    expect(editor().querySelector('img')?.getAttribute('src')).toBe('/uploads/image.webp');
    expect(editor().querySelector('.editor-math .katex')).not.toBeNull();
    expect(editor().querySelector('[data-editor-color="blue"]')?.textContent).toBe('blue');
    const saved = output();
    await click('源码');
    expect(document.querySelector<HTMLTextAreaElement>('[aria-label="Markdown 源码"]')!.value).toBe(saved);
    await click('所见即所得');
    expect(editor().querySelectorAll('a')).toHaveLength(3);
    expect(editor().querySelector('img')).not.toBeNull();
    expect(output()).toBe(saved);
  });

  it('不完整的链接、图片、公式、颜色和单词内下划线保持原文', async () => {
    await mount();
    const literal = 'foo_bar_baz [link](https://example.com ![image](photo $unfinished <color=red>unclosed';
    await type(literal);
    expect(editor().textContent).toBe(literal);
    expect(editor().querySelector('a,img,.editor-math,[data-editor-color],em')).toBeNull();
  });

  it.each([' ', '\u00a0'])('完整 *xxx* 保留符号，输入确认空格 %s 后变斜体并保留光标后的空格', async (space) => {
    await mount();
    await type('*xxx*');
    expect(editor().querySelector('em')).toBeNull();
    expect(editor().textContent).toBe('*xxx*');
    await type(space);
    expect(editor().querySelector('em')?.textContent).toBe('xxx');
    expect(editor().textContent).toBe('xxx' + space);
    await type('plain');
    expect(editor().querySelector('em')?.textContent).toBe('xxx');
    expect(editor().textContent).toBe('xxx' + space + 'plain');
  });

  it('载入的转义字面后输入空格不变成格式', async () => {
    await mount('\\*literal\\*');
    await act(() => editor().dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
    const text = editor().querySelector('p')!.firstChild!;
    await act(() => {
      const range = document.createRange();
      range.setStart(text, text.textContent!.length);
      range.collapse(true);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    });
    await type(' ');
    expect(editor().querySelector('em')).toBeNull();
    expect(editor().textContent).toBe('*literal* ');
  });

  it.each([
    ['# ', 'h1'],
    ['- ', 'ul'],
    ['1. ', 'ol'],
    ['> ', 'blockquote'],
    ['```rust ', 'pre'],
  ])('块级 %s 仍由回车确认，空格保持普通输入', async (literal, selector) => {
    await mount();
    await type(literal);
    expect(editor().querySelector(selector)).toBeNull();
    expect(editor().textContent).toBe(literal);
    await act(() =>
      editor().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })),
    );
    expect(editor().querySelector(selector)).not.toBeNull();
  });

  it('转义、单词、日期和 URL 中的横线不被误认成删除线', async () => {
    await mount();
    await type('foo-bar-baz 2026-10-05 https://example.com/a-b-c \\-literal-');
    expect(editor().querySelector('del')).toBeNull();
    expect(editor().textContent).toContain('foo-bar-baz');
    expect(editor().textContent).toContain('2026-10-05');
    expect(editor().textContent).toContain('https://example.com/a-b-c');
  });
});
