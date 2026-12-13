import Papa from 'papaparse';
import { button, status } from './preview-ui.js';
import type { PreviewOptions } from './previews.js';

export function render(container: HTMLElement, options: PreviewOptions) {
  const parsed = Papa.parse<string[]>(options.text, {
    delimiter: /\.tsv$/i.test(options.path) ? '\t' : '',
    preview: 20001,
    dynamicTyping: false,
    skipEmptyLines: false
  });
  const records = parsed.data;
  const last = records.at(-1);
  if (/[\r\n]$/.test(options.text) && last?.length === 1 && last[0] === '') records.pop();
  const controls = document.createElement('div');
  controls.className = 'preview-controls';
  const label = document.createElement('label');
  const header = document.createElement('input');
  header.type = 'checkbox';
  header.checked = true;
  header.setAttribute('aria-label', '首行作为标题');
  label.append(header, document.createTextNode('首行标题'));
  const info = document.createElement('span');
  const previous = button('left', 'CSV 上一页', () => {
    page--;
    render();
  });
  const next = button('right', 'CSV 下一页', () => {
    page++;
    render();
  });
  controls.append(label, info, previous, next);
  const scroller = document.createElement('div');
  scroller.className = 'csv-preview';
  const table = document.createElement('table');
  table.setAttribute('aria-label', 'CSV 表格');
  scroller.append(table);
  container.append(controls, scroller);
  let page = 0;
  function render() {
    const start = header.checked ? 1 : 0;
    const count = Math.max(0, records.length - start);
    const pages = Math.max(1, Math.ceil(count / 100));
    page = Math.max(0, Math.min(page, pages - 1));
    const columns = Math.min(
      200,
      records.reduce((maximum, row) => Math.max(maximum, row.length), 0)
    );
    info.textContent = `${count} 行 · ${columns} 列 · ${page + 1} / ${pages}${parsed.meta.truncated ? ' · 已截断' : ''}`;
    previous.disabled = page === 0;
    next.disabled = page >= pages - 1;
    table.replaceChildren();
    const head = document.createElement('thead');
    const heading = document.createElement('tr');
    for (let col = 0; col < columns; col++) {
      const cell = document.createElement('th');
      cell.textContent = header.checked ? records[0]?.[col] || '' : String(col + 1);
      heading.append(cell);
    }
    head.append(heading);
    table.append(head);
    const body = document.createElement('tbody');
    for (const record of records.slice(start + page * 100, start + (page + 1) * 100)) {
      const row = document.createElement('tr');
      for (let col = 0; col < columns; col++) {
        const cell = document.createElement('td');
        cell.textContent = record[col] || '';
        row.append(cell);
      }
      body.append(row);
    }
    table.append(body);
  }
  header.addEventListener('change', () => {
    page = 0;
    render();
  });
  render();
  if (parsed.errors.length) container.append(status(`CSV：${parsed.errors[0].message}`, 'error'));
}
