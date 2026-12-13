import { utilityBody, utilityDialog } from './dom.js';
import { WorkbenchIcons } from './icons.js';
import { findItems, highlight, indexItem, type IndexedItem } from './quick-match.js';
import type { PickerItem } from './types.js';
import { notifyError, openUtility } from './ui.js';

const filters = [
  [undefined, '全部'],
  ['tab', '标签'],
  ['file', '文件'],
  ['command', '命令']
] as const;

const rowHeight = 50;

function makeOption(row: IndexedItem, words: string[], index: number, size: number) {
  const { item, fields } = row;
  const button = document.createElement('button');
  button.type = 'button';
  button.tabIndex = -1;
  button.className = 'picker-item';
  button.id = 'picker-option-' + index;
  button.setAttribute('role', 'option');
  button.setAttribute('aria-selected', 'false');
  button.setAttribute('aria-posinset', String(index + 1));
  button.setAttribute('aria-setsize', String(size));
  button.disabled = Boolean(item.disabled);
  if (item.kind) {
    button.dataset.kind = item.kind;
    button.append(WorkbenchIcons(item.kind === 'tab' ? 'tabs' : item.kind));
  }

  const text = document.createElement('span');
  const name = document.createElement('bdi');
  name.className = 'picker-label';
  highlight(name, fields[0], words);
  text.append(name);
  if (fields[1]) {
    const detail = document.createElement('small');
    const path = document.createElement('bdi');
    const matched = highlight(path, fields[1], words);
    if (item.detail || matched) {
      detail.append(path);
      text.append(detail);
    }
  }
  button.title = item.detail ? item.label + '\n' + item.detail : item.label;
  button.append(text);
  if (item.shortcut) {
    const key = document.createElement('kbd');
    highlight(key, item.shortcut, words);
    button.append(key);
  }
  return button;
}

export function showPicker(title: string, items: PickerItem[]) {
  openUtility(title);
  const palette = title === '命令面板';
  const indexed = items.map(indexItem);
  const field = document.createElement('div');
  field.className = 'picker-field';
  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = palette ? '搜索标签、文件或命令' : '搜索' + title;
  search.className = 'picker-search';
  search.autocomplete = 'off';
  search.spellcheck = false;
  search.setAttribute('aria-label', '搜索' + title);
  search.setAttribute('role', 'combobox');
  search.setAttribute('aria-expanded', 'true');
  search.setAttribute('aria-autocomplete', 'list');
  search.setAttribute('aria-controls', 'pickerList');
  field.append(WorkbenchIcons('search'), search);
  utilityBody.append(field);

  let filter = 0;
  const bar = document.createElement('div');
  if (palette) {
    bar.className = 'picker-filters';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', '搜索范围');
    filters.forEach(([, label], i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.title = label + '（Alt + ← / → 切换）';
      button.addEventListener('click', () => changeFilter(i));
      bar.append(button);
    });
    utilityBody.append(bar);
  }

  const list = document.createElement('div');
  list.id = 'pickerList';
  list.className = 'picker-list';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', title);
  const info = document.createElement('div');
  info.className = 'picker-info';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  const hint = document.createElement('span');
  hint.textContent = (palette ? 'Alt + ← → 切换范围　' : '') + '↑ ↓ 选择　Enter 确认　Esc 关闭';
  info.append(status, hint);
  utilityBody.append(list, info);

  let index = -1;
  let rows: IndexedItem[] = [];
  let words: string[] = [];
  let virtual = false;
  const mounted = new Map<number, HTMLButtonElement>();

  function activate(item?: PickerItem) {
    if (!item || item.disabled || !utilityDialog.open) return;
    utilityDialog.close();
    Promise.resolve().then(item.action).catch(notifyError);
  }

  // Keep the active option in the accessibility tree even after scrolling away from it.
  function paint() {
    const start = virtual ? Math.max(0, Math.floor(list.scrollTop / rowHeight) - 8) : 0;
    const end = virtual
      ? Math.min(rows.length, start + 16 + Math.ceil(list.clientHeight / rowHeight))
      : rows.length;
    for (const [i, node] of mounted) {
      if (i !== index && (i < start || i >= end)) {
        node.remove();
        mounted.delete(i);
      }
    }
    let before: HTMLButtonElement | null = null;
    function mount(i: number) {
      let button = mounted.get(i);
      if (!button) {
        const row = rows[i];
        button = makeOption(row, words, i, rows.length);
        button.addEventListener('click', () => activate(row.item));
        if (virtual) button.style.top = i * rowHeight + 'px';
        list.insertBefore(button, before);
        mounted.set(i, button);
      }
      before = button;
    }
    if (index >= end) mount(index);
    for (let i = end - 1; i >= start; i--) mount(i);
    if (index >= 0 && index < start) mount(index);
  }

  function select(next: number) {
    mounted.get(index)?.setAttribute('aria-selected', 'false');
    index = next;
    paint();
    const active = mounted.get(index);
    if (active) {
      active.setAttribute('aria-selected', 'true');
      search.setAttribute('aria-activedescendant', active.id);
      active.scrollIntoView({ block: 'nearest' });
    } else search.removeAttribute('aria-activedescendant');
  }

  function render() {
    ({ rows, words } = findItems(indexed, search.value, filters[filter][0]));
    mounted.clear();
    list.replaceChildren();
    list.scrollTop = 0;
    virtual = rows.length > 60;
    list.classList.toggle('picker-virtual', virtual);
    if (virtual) {
      list.style.setProperty('--row-height', rowHeight + 'px');
      list.style.setProperty('--list-height', rowHeight * rows.length + 'px');
    }
    if (!rows.length) {
      const empty = document.createElement('div');
      empty.className = 'picker-empty';
      empty.textContent = words.length ? '无匹配项' : '暂无' + (filter ? filters[filter][1] : '可选项');
      list.append(empty);
    }
    select(rows.findIndex(({ item }) => !item.disabled));
    status.textContent = rows.length + ' 项结果' + (rows.length && index < 0 ? ' · 均不可用' : '');
  }

  function changeFilter(next: number) {
    filter = next;
    Array.from(bar.children).forEach((button, i) => button.setAttribute('aria-pressed', String(i === filter)));
    render();
    search.focus({ preventScroll: true });
  }

  list.addEventListener('scroll', () => {
    if (virtual) paint();
  });
  let composing = false;
  search.addEventListener('compositionstart', () => (composing = true));
  search.addEventListener('compositionend', () => {
    composing = false;
    render();
  });
  search.addEventListener('input', (event) => {
    if (!composing && !(event as InputEvent).isComposing) render();
  });
  search.addEventListener('keydown', (event) => {
    if (composing || event.isComposing || event.keyCode === 229) return;
    const key = event.key;
    if (palette && event.altKey && (key === 'ArrowLeft' || key === 'ArrowRight')) {
      event.preventDefault();
      changeFilter((filter + (key === 'ArrowLeft' ? -1 : 1) + filters.length) % filters.length);
    } else if (key === 'Enter' || key === 'Escape') {
      event.preventDefault();
      if (key === 'Escape') utilityDialog.close();
      else activate(rows[index]?.item);
    } else {
      const edge = key === 'Home' || key === 'End';
      const page = key === 'PageUp' || key === 'PageDown';
      if (edge && search.value && !event.ctrlKey) return;
      if (!page && !edge && key !== 'ArrowDown' && key !== 'ArrowUp') return;
      event.preventDefault();
      if (index < 0) return;
      const dir = key === 'Home' || key.endsWith('Up') ? -1 : 1;
      const step = page ? Math.max(1, Math.floor(list.clientHeight / rowHeight)) : 1;
      let target = Math.min(rows.length - 1, Math.max(0, index + dir * (edge ? rows.length : step)));
      while (rows[target]?.item.disabled) target += dir;
      if (!rows[target]) {
        target = dir > 0 ? rows.length - 1 : 0;
        while (rows[target]?.item.disabled) target -= dir;
      }
      if (target !== index) select(target);
    }
  });
  changeFilter(0);
}
