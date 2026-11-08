// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { compareValues, initTables } from './table-sort';

afterEach(() => {
  document.body.innerHTML = '';
});
describe('表格排序', () => {
  it('完整数字按数值排序，日期不会被 parseFloat 截断成同一年', () => {
    expect(compareValues('1,200', '20')).toBeGreaterThan(0);
    expect(compareValues('2026-09-01', '2026-10-01')).toBeLessThan(0);
  });
  it('缺少单元格不抛异常，键盘可以排序，重复初始化只绑定一次', () => {
    document.body.innerHTML =
      '<table><thead><tr><th>名称</th><th data-sortable>数值</th></tr></thead><tbody><tr><td>缺失</td></tr><tr><td>二</td><td>2</td></tr><tr><td>一</td><td>1</td></tr></tbody></table>';
    initTables();
    initTables();
    const header = document.querySelector<HTMLTableCellElement>('[data-sortable]')!;
    header.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(header.getAttribute('aria-sort')).toBe('ascending');
    expect(Array.from(document.querySelectorAll('tbody tr')).map((r) => r.firstChild!.textContent)).toEqual([
      '缺失',
      '一',
      '二',
    ]);
    header.click();
    expect(header.getAttribute('aria-sort')).toBe('descending');
  });
});
