/**
 * 表格点击排序（渐进增强）。
 *
 * 只在含表格的页面注入（构建时决定，见 prerender.tsx）。
 * 点击带 [data-sortable] 的 th，按该列排序 tbody 行；再点一次反转。
 * 无 JS 时表格照常展示，仅不可排序。
 */

export {}; // 模块标记：避免顶层函数污染全局作用域

function cellValue(cell: Element): string {
  return (cell.textContent ?? '').trim();
}

function compareValues(a: string, b: string): number {
  // 数字列按数值比，其他按字符串比
  const na = parseFloat(a.replace(/,/g, ''));
  const nb = parseFloat(b.replace(/,/g, ''));
  if (a !== '' && b !== '' && !Number.isNaN(na) && !Number.isNaN(nb)) {
    return na - nb;
  }
  return a.localeCompare(b, undefined, { numeric: true });
}

function sortTable(table: HTMLTableElement, th: HTMLTableCellElement): void {
  const tbody = table.tBodies[0];
  if (!tbody) return;
  const colIndex = th.cellIndex;
  const current = th.getAttribute('aria-sort');
  const ascending = current !== 'ascending';

  const rows = Array.from(tbody.rows);
  rows.sort((ra, rb) => {
    const c = compareValues(cellValue(ra.cells[colIndex]), cellValue(rb.cells[colIndex]));
    return ascending ? c : -c;
  });
  for (const row of rows) tbody.appendChild(row);

  for (const h of table.querySelectorAll('th[aria-sort]')) h.removeAttribute('aria-sort');
  th.setAttribute('aria-sort', ascending ? 'ascending' : 'descending');
}

function init(): void {
  for (const th of document.querySelectorAll('th[data-sortable]')) {
    const cell = th as HTMLTableCellElement;
    cell.style.cursor = 'pointer';
    cell.title = '点击排序';
    cell.addEventListener('click', () => {
      const table = cell.closest('table');
      if (table) sortTable(table, cell);
    });
  }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
}
