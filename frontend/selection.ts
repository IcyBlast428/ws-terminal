import { byId, directoryTreeEl } from './dom.js';
import { authState, explorer, selectedEntries } from './state.js';

export function visibleEntryPaths(): string[] {
  return [...directoryTreeEl.querySelectorAll<HTMLElement>('.tree-row')]
    .map((row) => row.dataset.path)
    .filter((value): value is string => value !== undefined && value !== '/' && value !== explorer.treeRoot);
}

export function updateSelectionControls() {
  const available = visibleEntryPaths();
  const checkbox = byId<HTMLInputElement>('selectAllEntries');
  checkbox.checked = Boolean(available.length && available.every((value) => selectedEntries.has(value)));
  checkbox.indeterminate = !checkbox.checked && available.some((value) => selectedEntries.has(value));
  checkbox.disabled = !authState.authenticated || explorer.batchBusy || !available.length;
  byId('selectionCount').textContent = String(selectedEntries.size);
  for (const id of ['copyEntriesButton', 'cutEntriesButton', 'duplicateEntriesButton', 'deleteEntriesButton'])
    byId<HTMLButtonElement>(id).disabled =
      !authState.authenticated || explorer.batchBusy || !selectedEntries.size;
  byId<HTMLButtonElement>('pasteEntriesButton').disabled =
    !authState.authenticated || explorer.batchBusy || !explorer.fileClipboard?.paths.length;
  byId('clipboardStatus').textContent = explorer.fileClipboard
    ? `${explorer.fileClipboard.operation === 'move' ? '待移动' : '待复制'} ${explorer.fileClipboard.paths.length} 项`
    : '';
  for (const row of directoryTreeEl.querySelectorAll<HTMLElement>('.tree-row')) {
    const selected = row.dataset.path !== undefined && selectedEntries.has(row.dataset.path);
    row.classList.toggle('selected', selected);
    const toggle = row.querySelector<HTMLInputElement>('.tree-select');
    if (toggle) toggle.checked = selected;
    row.querySelector('.tree-main')?.setAttribute('aria-selected', String(selected));
  }
}

export function selectEntry(value: string, event: MouseEvent, toggle: boolean) {
  if (explorer.batchBusy || value === '/') return;
  const visible = visibleEntryPaths();
  if (
    event.shiftKey &&
    explorer.selectionAnchor &&
    visible.includes(explorer.selectionAnchor) &&
    visible.includes(value)
  ) {
    const bounds = [visible.indexOf(explorer.selectionAnchor), visible.indexOf(value)].sort((a, b) => a - b);
    for (const path of visible.slice(bounds[0], bounds[1] + 1)) selectedEntries.add(path);
  } else {
    if (toggle && selectedEntries.has(value)) selectedEntries.delete(value);
    else selectedEntries.add(value);
    explorer.selectionAnchor = value;
  }
  updateSelectionControls();
}
