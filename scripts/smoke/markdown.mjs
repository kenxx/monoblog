/** 复用已发布文章验证自有 Markdown 语法，不增加页面或改变增量测试文章。 */
import assert from 'node:assert/strict';

const metadataMarker = 'SMOKE_METADATA_NOT_BODY';
const colorText = '红色集成文本';

export function integrationArticle(category, tag, imageUrl) {
  const title = 'Integration';
  const slug = 'integration';
  const summary = '固定语法集成摘要';
  // API 关系字段与源文元信息使用同一批实际对象，避免两种格式指向不同内容。
  const metadata = [
    '<metadata>',
    `title: ${JSON.stringify(title)}`,
    `slug: ${slug}`,
    `summary: ${JSON.stringify(summary)}`,
    `cover: ${JSON.stringify(imageUrl)}`,
    `category: #${category.slug}`,
    `tags: ${JSON.stringify([tag.name])}`,
    `smoke_internal: ${metadataMarker}`,
    '</metadata>',
  ].join('\n');
  const body = [
    '# 标题',
    `![本地图片](${imageUrl})`,
    `文字颜色：<color=red>**${colorText}**</color>。`,
    '行内公式 $x^2 + y^2$。',
    '$$\n\\frac{a}{b}\n$$',
    '| a | b |\n|---|---|\n| 1 | 2 |',
    '```mermaid\ngraph LR\n A-->B\n```',
    '```rust\nfn main() {}\n```',
  ].join('\n\n');
  return {
    title, slug, summary, category_id: category.id, tags: [tag.id],
    comments_enabled: true, cover_url: imageUrl, content_md: `${metadata}\n\n${body}`,
  };
}

export function assertMarkdownPublication(html, category) {
  assert.ok(!html.includes(metadataMarker), 'metadata-only fields must not leak into published HTML');
  assert.doesNotMatch(html, /<metadata>|&lt;metadata&gt;|category: #/, 'metadata must not render as article body');
  assert.ok(html.includes(`href="/categories/${encodeURIComponent(category.slug)}/"`), 'published category must match source #slug and API relationship');
  assert.match(html, /<span style="color:red"><strong>红色集成文本<\/strong><\/span>/, 'color syntax must render semantic inline Markdown');
  assert.equal([...html.matchAll(/class="katex"/g)].length, 2, 'inline and block formulas must both render through KaTeX');
  assert.match(html, /class="katex-display"/, 'block formula must use display layout');
  assert.equal([...html.matchAll(/<math\b/g)].length, 2, 'both formulas must include accessible static MathML');
  assert.ok(html.includes('<annotation encoding="application/x-tex">x^2 + y^2</annotation>'), 'inline formula source must survive rendering');
  assert.ok(html.includes('<annotation encoding="application/x-tex">\\frac{a}{b}</annotation>'), 'block formula source must survive rendering');
  assert.ok(!html.includes('<color=red>') && !html.includes('$x^2 + y^2$'), 'custom syntax must not remain unrendered');
}
