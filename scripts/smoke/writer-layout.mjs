import assert from 'node:assert/strict';

export async function checkWriterAlignment(page) {
  const metadata = page.locator('[data-article-metadata]');
  const editor = page.locator('.editor-surface');
  const summary = metadata.getByRole('textbox', { name: '摘要' });
  await summary.waitFor();
  const edges = async (loc) => {
    const { x, width } = await loc.boundingBox();
    return [x, x + width];
  };
  const editorEdges = await edges(editor);
  const summaryEdges = await edges(summary);
  for (const i of [0, 1]) assert.ok(Math.abs(editorEdges[i] - summaryEdges[i]) <= 1,
    `editor/metadata alignment: editor ${editorEdges}; summary ${summaryEdges}`);
  for (const [control, label] of [
    ['标题', 'AI 润色标题'],
    ['slug（中文自动转拼音）', 'AI 生成 slug'],
    ['分类名称或 #slug', 'AI 自动分类'],
    ['标签（逗号分隔）', 'AI 自动标签'],
  ]) {
    const input = await metadata.getByRole('textbox', { name: control, exact: true }).boundingBox();
    const button = await metadata.getByRole('button', { name: label, exact: true }).boundingBox();
    assert.ok(input && button && button.x >= input.x + input.width - 1
      && Math.abs(button.y + button.height / 2 - input.y - input.height / 2) <= 1,
    `${label} must be visibly next to its input, not its label`);
  }
}

export async function checkSourceWidth(page) {
  const result = await page.locator('.editor-source').evaluate((source) => {
    const frame = source.closest('.editor-surface').getBoundingClientRect();
    const field = source.getBoundingClientRect();
    return field.left >= frame.left && field.right <= frame.right;
  });
  assert.equal(result, true, 'source text area must fit inside the editor');
}
