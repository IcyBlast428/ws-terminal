import { utilityBody, utilityDialog } from './dom.js';
import type { PickerItem } from './types.js';
import { notifyError, openUtility } from './ui.js';

export function showPicker(title: string, items: PickerItem[]) {
  openUtility(title);
  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = title === '命令面板' ? '搜索命令、标签与当前目录已加载的文件' : '搜索' + title;
  search.className = 'picker-search';
  search.setAttribute('aria-label', `搜索${title}`);
  search.setAttribute('role', 'combobox');
  search.setAttribute('aria-expanded', 'true');
  search.setAttribute('aria-controls', 'pickerList');
  const list = document.createElement('div');
  list.id = 'pickerList';
  list.className = 'picker-list';
  list.setAttribute('role', 'listbox');
  utilityBody.append(search, list);

  let index = 0;
  let filtered: PickerItem[] = [];
  function activate(item: PickerItem | undefined) {
    if (!item || item.disabled) return;
    utilityDialog.close();
    Promise.resolve().then(item.action).catch(notifyError);
  }
  function render() {
    const query = search.value.toLowerCase().trim();
    filtered = items.filter((item) =>
      `${item.label} ${item.detail || ''} ${item.shortcut || ''}`.toLowerCase().includes(query)
    );
    index = Math.max(0, Math.min(index, filtered.length - 1));
    list.replaceChildren();
    filtered.forEach((item, offset) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'picker-item';
      button.id = `picker-option-${offset}`;
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', String(offset === index));
      button.disabled = Boolean(item.disabled);
      const text = document.createElement('span');
      text.textContent = item.label;
      const detail = document.createElement('small');
      detail.textContent = item.detail || '';
      text.append(detail);
      button.append(text);
      if (item.shortcut) {
        const key = document.createElement('kbd');
        key.textContent = item.shortcut;
        button.append(key);
      }
      button.addEventListener('click', () => activate(item));
      list.append(button);
    });
    if (!filtered.length) list.textContent = '无匹配项';
    search.setAttribute('aria-activedescendant', filtered.length ? `picker-option-${index}` : '');
    list.children[index]?.scrollIntoView({ block: 'nearest' });
  }
  search.addEventListener('input', () => {
    index = 0;
    render();
  });
  search.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      index += event.key === 'ArrowDown' ? 1 : -1;
      render();
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      activate(filtered[index]);
    }
  });
  render();
  requestAnimationFrame(() => search.focus());
}
