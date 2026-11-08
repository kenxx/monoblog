import { Document, isMap, isScalar, parseDocument } from 'yaml';

export type MarkdownMetadata = Record<string, unknown> & {
  title?: string;
  slug?: string;
  summary?: string;
  cover?: string;
  category?: string;
  tags?: string[];
};

export interface MetadataReadResult {
  body: string;
  /** 原始元信息段，包括结束标签行的换行。prefix + body 精确恢复源文。 */
  prefix: string;
  hasMetadata: boolean;
  metadata?: MarkdownMetadata;
  error?: string;
}

const STRING_FIELDS = new Set(['title', 'slug', 'summary', 'cover', 'category']);
const OPENING = /^(?:\uFEFF)?(?:[ \t]*\r?\n)*<metadata>[ \t]*\r?\n/;
const CLOSING = /^<\/metadata>[ \t]*(?:\r?\n|$)/m;

function normalizeField(key: string, value: unknown): unknown {
  if (STRING_FIELDS.has(key)) {
    if (value === null) return '';
    if (typeof value !== 'string') throw new Error(`元信息字段 ${key} 必须是文字`);
  }
  if (key === 'tags') {
    const tags = value === null ? [] : typeof value === 'string' ? value.split(',') : value;
    if (!Array.isArray(tags) || !tags.every((tag) => typeof tag === 'string')) {
      throw new Error('元信息字段 tags 必须是逗号分隔的文字或文字列表');
    }
    return [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))];
  }
  return value;
}

function parseHeader(source: string) {
  // 写作语法允许 category: #slug。只处理顶层字段，保留其它 YAML 注释与多行摘要。
  const yaml = source.replace(
    /^(category:[ \t]+)(#[^\s#]+)([ \t]*(?:#[^\r\n]*)?)(\r?)$/gm,
    (_line, key: string, slug: string, comment: string, cr: string) => `${key}${JSON.stringify(slug)}${comment}${cr}`,
  );
  const doc = parseDocument(yaml, { uniqueKeys: true, prettyErrors: false, strict: true });
  if (doc.errors.length) throw new Error(`元信息 YAML 无效：${doc.errors[0].message}`);
  if (doc.warnings.length) throw new Error(`元信息 YAML 无效：${doc.warnings[0].message}`);
  if (doc.contents !== null && !isMap(doc.contents)) throw new Error('元信息必须是 YAML 字段映射');
  // YAML 的限额阻止指数级 alias 展开；未知字段仍原样留在 Document 中。
  const values = doc.toJS({ maxAliasCount: 100 }) as Record<string, unknown> | null;
  const ancestors = new Set<object>();
  const checkAliases = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if (ancestors.has(value)) throw new Error('元信息不能包含循环引用');
    ancestors.add(value);
    for (const child of Object.values(value)) checkAliases(child);
    ancestors.delete(value);
  };
  checkAliases(values);
  const metadata: MarkdownMetadata = Object.create(null) as MarkdownMetadata;
  if (isMap(doc.contents)) {
    for (const pair of doc.contents.items) {
      if (!isScalar(pair.key) || typeof pair.key.value !== 'string') {
        throw new Error('元信息字段名必须是文字');
      }
      const key = pair.key.value;
      const value = values?.[key];
      Object.defineProperty(metadata, key, {
        value: normalizeField(key, value),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
  }
  return { doc, metadata };
}

function locateHeader(md: string) {
  const open = OPENING.exec(md);
  if (!open) return null;
  const rest = md.slice(open[0].length);
  const close = CLOSING.exec(rest);
  if (!close) throw new Error('元信息缺少独立的 </metadata> 结束标签');
  const end = open[0].length + close.index + close[0].length;
  const openingStart = open[0].lastIndexOf('<metadata>');
  return {
    yaml: rest.slice(0, close.index),
    leading: md.slice(0, openingStart),
    prefix: md.slice(0, end),
    body: md.slice(end),
  };
}

/** 仅识别文档开头独立的标签；代码围栏、行内代码和正文中的示例保持正文。 */
export function readMetadata(md: string): MetadataReadResult {
  try {
    const header = locateHeader(md);
    if (!header) return { body: md, prefix: '', hasMetadata: false };
    try {
      return {
        body: header.body,
        prefix: header.prefix,
        hasMetadata: true,
        metadata: parseHeader(header.yaml).metadata,
      };
    } catch (error) {
      return {
        body: header.body,
        prefix: header.prefix,
        hasMetadata: true,
        error: error instanceof Error ? error.message : '元信息 YAML 无效',
      };
    }
  } catch (error) {
    return {
      body: '',
      prefix: md,
      hasMetadata: true,
      error: error instanceof Error ? error.message : '元信息 YAML 无效',
    };
  }
}

/** 修改给定字段，保留未知字段、YAML 注释和完整正文；null 删除，undefined 不修改。 */
export function writeMetadata(md: string, patch: Record<string, unknown>): string {
  const header = locateHeader(md);
  const doc = header ? parseHeader(header.yaml).doc : new Document({});
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (value === null) {
      doc.delete(key);
    } else {
      const normalized = normalizeField(key, value);
      // CSV 是常见格式；带逗号的标签名用 YAML 列表，避免往返时拆成两个标签。
      const tags = key === 'tags' ? (normalized as string[]) : null;
      doc.set(key, tags && !tags.some((tag) => tag.includes(',')) ? tags.join(', ') : normalized);
    }
  }
  const yaml = doc.toString({ lineWidth: 0 });
  // 检查新增的未知字段也形成合法 YAML，禁止含循环引用等无法再读取的数据。
  parseHeader(yaml);
  return `${header?.leading ?? ''}<metadata>\n${yaml}</metadata>\n${header?.body ?? md}`;
}
