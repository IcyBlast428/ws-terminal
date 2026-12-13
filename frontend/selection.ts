import { byId, directoryTreeEl } from './dom.js';
import { authState, explorer, selectedEntries } from './state.js';
import { choose } from './ui.js';

let manualSelection = false;

// In explicit multiselect mode the entire row becomes a tap target. Keyboard
// users keep Enter for opening an entry, Space for toggling its selection.
export function selectingByClick(event: MouseEvent) {
  return event.ctrlKey || event.metaKey || event.shiftKey || (manualSelection && event.detail > 0);
}

export function visibleEntryPaths() {
  return [...directoryTreeEl.querySelectorAll<HTMLElement>('.tree-row')]
    .map((row) => row.dataset.path)
    .filter((value): value is string => value !== undefined && value !== '/' && value !== explorer.treeRoot);
}

export function clearSelection() {
  const changed = manualSelection || selectedEntries.size > 0;
  manualSelection = false;
  selectedEntries.clear();
  explorer.selectionAnchor = null;
  if (changed) updateSelectionControls();
}

export function setupSelection() {
  byId('multiSelectButton').addEventListener('click', () => {
    if (manualSelection || selectedEntries.size) clearSelection();
    else {
      manualSelection = true;
      updateSelectionControls();
    }
  });
  byId('clearSelectionButton').addEventListener('click', () => {
    clearSelection();
    byId('multiSelectButton').focus();
  });
  byId('keepVisibleButton').addEventListener('click', () => {
    const visible = new Set(visibleEntryPaths());
    for (const value of selectedEntries) if (!visible.has(value)) selectedEntries.delete(value);
    explorer.selectionAnchor = null;
    updateSelectionControls();
    byId(selectedEntries.size ? 'selectAllEntries' : 'multiSelectButton').focus();
  });
}

// Ask at selection time, before cutting/copying. Pasting into a different folder
// must still use the explicitly chosen paths even though the sources are offscreen.
export async function confirmSelectionScope(paths: string[], label: string) {
  const available = new Set(visibleEntryPaths());
  const visible = paths.filter((value) => available.has(value));
  if (visible.length === paths.length || paths.every((path) => !selectedEntries.has(path))) return paths;
  const hidden = paths.length - visible.length;
  const choice = await choose(
    '确认' + label + '范围',
    `已选 ${paths.length} 项，其中 ${hidden} 项因筛选、折叠或目录变化而不可见。请选择要${label}的范围。`,
    [
      { label: '取消', value: 'cancel' },
      ...(visible.length ? [{ label: `仅可见的 ${visible.length} 项`, value: 'visible' }] : []),
      { label: `全部 ${paths.length} 项（含不可见项）`, value: 'all', danger: label === '删除' }
    ]
  );
  if (!authState.authenticated || explorer.batchBusy) return [];
  if (choice === 'all') return paths;
  return choice === 'visible' ? visible : [];
}

export function updateSelectionControls() {
  const available = visibleEntryPaths();
  const checkbox = byId<HTMLInputElement>('selectAllEntries');
  const count = selectedEntries.size;
  const visibleCount = count ? available.filter((value) => selectedEntries.has(value)).length : 0;
  const hidden = count - visibleCount;
  const disabled = !authState.authenticated || explorer.batchBusy;
  const active = manualSelection || count > 0;
  directoryTreeEl.classList.toggle('is-selecting', active);
  byId('selectionToolbar').hidden = !active;
  byId('multiSelectButton').setAttribute('aria-pressed', String(active));
  for (const id of ['multiSelectButton', 'clearSelectionButton', 'keepVisibleButton', 'clearClipboardButton'])
    byId<HTMLButtonElement>(id).disabled = disabled;
  checkbox.checked = available.length > 0 && visibleCount === available.length;
  checkbox.indeterminate = !checkbox.checked && visibleCount > 0;
  checkbox.disabled = disabled || !available.length;
  byId('selectionCount').textContent = String(count);
  byId('hiddenSelection').hidden = !hidden;
  byId('hiddenSelectionText').textContent = hidden ? `含 ${hidden} 项不可见` : '';
  for (const id of ['copyEntriesButton', 'cutEntriesButton', 'duplicateEntriesButton', 'deleteEntriesButton'])
    byId<HTMLButtonElement>(id).disabled = disabled || !count;
  byId('clipboardRow').hidden = !explorer.fileClipboard?.paths.length;
  byId<HTMLButtonElement>('pasteEntriesButton').disabled = disabled || !explorer.fileClipboard?.paths.length;
  byId('clipboardStatus').textContent = explorer.fileClipboard
    ? `${explorer.fileClipboard.operation === 'move' ? '待移动' : '待复制'} ${explorer.fileClipboard.paths.length} 项`
    : '';
  for (const row of directoryTreeEl.querySelectorAll<HTMLElement>('.tree-row')) {
    const selected = row.dataset.path !== undefined && selectedEntries.has(row.dataset.path);
    row.classList.toggle('selected', selected);
    const toggle = row.querySelector<HTMLInputElement>('.tree-select');
    if (toggle) {
      toggle.checked = selected;
      toggle.disabled = disabled || row.dataset.path === explorer.treeRoot;
    }
    row.querySelector('.tree-main')?.setAttribute('aria-selected', String(selected));
  }
}

export function selectEntry(value: string, event: Pick<MouseEvent, 'shiftKey'>, toggle: boolean) {
  if (explorer.batchBusy || value === '/' || value === explorer.treeRoot) return;
  if (event.shiftKey && explorer.selectionAnchor) {
    const visible = visibleEntryPaths();
    const start = visible.indexOf(explorer.selectionAnchor);
    const end = visible.indexOf(value);
    if (start >= 0 && end >= 0) {
      for (const path of visible.slice(Math.min(start, end), Math.max(start, end) + 1))
        selectedEntries.add(path);
      updateSelectionControls();
      return;
    }
  }
  if (toggle && selectedEntries.has(value)) selectedEntries.delete(value);
  else selectedEntries.add(value);
  explorer.selectionAnchor = value;
  updateSelectionControls();
}
