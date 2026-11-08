import { describe, expect, it } from 'vitest';
import { readMetadata, writeMetadata } from './markdown-metadata.js';

describe('Markdown 元信息', () => {
  it('读取字段、多行摘要和 CSV 标签，并精确保留原始分隔及正文', () => {
    const md =
      '\uFEFF\r\n<metadata>\r\ntitle: 中文标题\r\nslug: hello\r\nsummary: |\r\n  第一行\r\n  第二行\r\ncover: /uploads/cover.png\r\ncategory: "#writing"\r\ntags: Markdown, 写作, Markdown,\r\ncustom:\r\n  theme: minimal\r\n</metadata>\r\n\r\n# 正文\r\n';
    const read = readMetadata(md);
    expect(read.error).toBeUndefined();
    expect(read.metadata).toMatchObject({
      title: '中文标题',
      slug: 'hello',
      summary: '第一行\n第二行\n',
      cover: '/uploads/cover.png',
      category: '#writing',
      tags: ['Markdown', '写作'],
      custom: { theme: 'minimal' },
    });
    expect(read.body).toBe('\r\n# 正文\r\n');
    expect(read.prefix + read.body).toBe(md);
  });

  it('仅更新提供的字段，保留未知字段、注释及正文', () => {
    const body = '\n正文  \n\n```yaml\nexample: value\n```\n';
    const md = `<metadata>\n# 留下说明\ntitle: old\nslug: fixed\ncustom:\n  colors: [red, blue] # 私有约定\nsummary: delete\n</metadata>\n${body}`;
    const updated = writeMetadata(md, {
      title: 'new',
      slug: undefined,
      summary: null,
      tags: ['写作', 'Markdown'],
      category: '#notes',
    });
    const read = readMetadata(updated);
    expect(read.body).toBe(body);
    expect(read.metadata).toMatchObject({
      title: 'new',
      slug: 'fixed',
      category: '#notes',
      tags: ['写作', 'Markdown'],
      custom: { colors: ['red', 'blue'] },
    });
    expect(read.metadata).not.toHaveProperty('summary');
    expect(updated).toContain('# 留下说明');
    expect(updated).toContain('# 私有约定');
  });

  it('从无头部源文写入，保留特殊字符和多行摘要', () => {
    const body = '# hello\n\n<metadata>这里只是正文示例</metadata>\n';
    const updated = writeMetadata(body, {
      title: 'a: b',
      summary: 'line 1\nline 2\n',
      tags: 'one, two, one',
      unknown: { enabled: true },
    });
    expect(readMetadata(updated)).toMatchObject({
      body,
      hasMetadata: true,
      metadata: { title: 'a: b', summary: 'line 1\nline 2\n', tags: ['one', 'two'], unknown: { enabled: true } },
    });
    expect(updated).toContain('summary: |');
  });

  it.each([
    '```yaml\n<metadata>\ntitle: demo\n</metadata>\n```',
    '`<metadata>`\ntitle: demo\n</metadata>',
    '    <metadata>\n    title: demo\n    </metadata>',
    '开头正文\n<metadata>\ntitle: demo\n</metadata>',
  ])('不识别代码或正文中的标签：%s', (md) => {
    expect(readMetadata(md)).toEqual({ body: md, prefix: '', hasMetadata: false });
  });

  it.each([
    '<metadata>\ntitle: one\ntitle: two\n</metadata>\nbody',
    '<metadata>\n[one, two]\n</metadata>\nbody',
    '<metadata>\ntitle: [wrong]\n</metadata>\nbody',
    '<metadata>\ntags: [good, 7]\n</metadata>\nbody',
    '<metadata>\nextra: &loop [*loop]\n</metadata>\nbody',
    '<metadata>\ntitle: missing close',
  ])('非法元信息给出错误且不被 writer 覆盖：%s', (md) => {
    expect(readMetadata(md)).toMatchObject({ hasMetadata: true, error: expect.any(String) });
    expect(() => writeMetadata(md, { title: 'replacement' })).toThrow();
  });

  it('多行摘要中的缩进结束标签不是元信息边界', () => {
    const read = readMetadata('<metadata>\nsummary: |\n  example\n  </metadata>\ntitle: real\n</metadata>\nbody');
    expect(read.metadata).toMatchObject({ title: 'real', summary: 'example\n</metadata>\n' });
    expect(read.body).toBe('body');
  });

  it('未知特殊字段不改变对象原型，空 known 字段归一化', () => {
    const read = readMetadata('<metadata>\n__proto__: {injected: true}\ntitle:\ntags:\n</metadata>\nbody');
    expect(Object.getPrototypeOf(read.metadata)).toBeNull();
    expect(read.metadata?.['__proto__']).toEqual({ injected: true });
    expect(read.metadata?.title).toBe('');
    expect(read.metadata?.tags).toEqual([]);
    expect({}).not.toHaveProperty('injected');
  });

  it('拒绝无效 writer patch', () => {
    expect(() => writeMetadata('body', { title: 12 })).toThrow('title');
    expect(() => writeMetadata('body', { tags: ['one', false] })).toThrow('tags');
  });

  it('带逗号的标签名用 YAML 列表无损保存', () => {
    expect(readMetadata(writeMetadata('body', { tags: ['one, two', 'three'] })).metadata?.tags).toEqual([
      'one, two',
      'three',
    ]);
  });

  it('支持用户未加引号的 category #slug，保持普通注释与摘要示例', () => {
    const md =
      '<metadata>\ncategory: #notes # 分类说明\ntitle: hello # 标题说明\nsummary: |\n  category: #example\ncustom: # 普通注释\n</metadata>\nbody';
    const read = readMetadata(md);
    expect(read.metadata).toMatchObject({
      category: '#notes',
      title: 'hello',
      summary: 'category: #example\n',
      custom: null,
    });
    expect(read.prefix + read.body).toBe(md);
    const updated = writeMetadata(md, { title: 'changed' });
    expect(readMetadata(updated).metadata?.category).toBe('#notes');
    expect(updated).toContain('# 分类说明');
    expect(updated).toContain('# 标题说明');
    expect(updated).toContain('# 普通注释');
    expect(updated).toContain('  category: #example');
    expect(readMetadata('<metadata>\r\ncategory: #notes\r\n</metadata>\r\nbody').metadata?.category).toBe('#notes');
  });
});
