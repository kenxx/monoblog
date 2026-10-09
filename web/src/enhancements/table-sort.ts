/**
 * 表格点击排序（渐进增强）。
 *
 * 只在含表格的页面注入（构建时决定，见 site.tsx）。
 * 点击带 [data-sortable] 的 th，按该列排序 tbody 行；再点一次反转。
 * 无 JS 时表格照常展示，仅不可排序。
 */

function cellValue(cell: Element | undefined): string {
  return (cell?.textContent ?? '').trim();
}

export function compareValues(a: string, b: string): number {
  // 数字列按数值比，其他按字符串比
  const number = /^[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)$/;
  const na = Number(a.replace(/,/g, ''));
  const nb = Number(b.replace(/,/g, ''));
  if (number.test(a) && number.test(b) && Number.isFinite(na) && Number.isFinite(nb)) {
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

export function initTables(scope: ParentNode = document): void {
  for (const th of scope.querySelectorAll('th[data-sortable]')) {
    const cell = th as HTMLTableCellElement;
    if (cell.dataset.sortInitialized) continue;
    cell.dataset.sortInitialized = 'true';
    cell.style.cursor = 'pointer';
    cell.title = '点击或按 Enter 排序';
    cell.tabIndex = 0;
    cell.addEventListener('click', () => {
      const table = cell.closest('table');
      if (table) sortTable(table, cell);
    });
    cell.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        cell.click();
      }
    });
  }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initTables(), { once: true });
  } else {
    initTables();
  }
}
