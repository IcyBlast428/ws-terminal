import { byId, directoryTreeEl, treeContextMenu } from './dom.js';
import { clearSelection, selectEntry } from './selection.js';
import { expandedDirectories, explorer } from './state.js';
import { dirname } from './paths.js';

// Roving focus gives the entire tree a single Tab stop. Use paths, not row
// positions, as listings can be replaced while a child directory is loading.
const target = '.tree-main, .tree-limit button';
const current = () =>
  directoryTreeEl.querySelector<HTMLButtonElement>(
    '.tree-main[tabindex="0"], .tree-limit button[tabindex="0"]'
  );

function markCurrent(button: HTMLButtonElement) {
  const old = current();
  if (old !== button && old) old.tabIndex = -1;
  button.tabIndex = 0;
}

function rowPath(element: Element | null) {
  return element?.closest<HTMLElement>('.tree-row')?.dataset.path;
}

function findRow(path: string) {
  return [...directoryTreeEl.querySelectorAll<HTMLButtonElement>('.tree-main')].find(
    (button) => rowPath(button) === path
  );
}

export function replaceTree(tree: HTMLUListElement) {
  const old = current();
  const focused = directoryTreeEl.contains(document.activeElement);
  const oldParent = old?.closest('.tree-limit')?.parentElement;
  const parent = oldParent?.parentElement?.querySelector<HTMLElement>(':scope > .tree-row')?.dataset.path;
  const oldCount = oldParent?.querySelectorAll(':scope > li > .tree-row').length ?? 0;
  const path = rowPath(old);
  const scrollTop = directoryTreeEl.scrollTop;
  directoryTreeEl.replaceChildren(tree);
  // Upon loading another page continue at the first new entry.
  const pageParent = parent ? findRow(parent)?.closest('li') : null;
  const pageEntry = pageParent?.querySelectorAll<HTMLButtonElement>(
    ':scope > ul > li > .tree-row > .tree-main'
  )[oldCount];
  const next =
    pageEntry ??
    (path ? findRow(path) : null) ??
    findRow(explorer.currentCwd) ??
    tree.querySelector<HTMLButtonElement>('.tree-main');
  if (next) next.tabIndex = 0;
  directoryTreeEl.scrollTop = scrollTop;
  if (focused) next?.focus();
}

export function setupTreeNavigation(toggle: (path: string) => void, closeMenu: () => void) {
  directoryTreeEl.addEventListener('focusin', (event) => {
    if (event.target instanceof HTMLButtonElement && event.target.matches(target)) markCurrent(event.target);
  });
  directoryTreeEl.addEventListener('keydown', (event) => {
    if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Escape' && directoryTreeEl.classList.contains('is-selecting')) {
      event.preventDefault();
      event.stopPropagation();
      clearSelection();
      current()?.focus();
      return;
    }
    if (!(event.target instanceof HTMLButtonElement) || !event.target.matches(target)) return;
    const button = event.target;
    const key = event.key;
    const path = rowPath(button);
    const buttons = [...directoryTreeEl.querySelectorAll<HTMLButtonElement>(target)];
    const index = buttons.indexOf(button);
    if (key === 'ArrowDown') buttons[index + 1]?.focus();
    else if (key === 'ArrowUp') buttons[index - 1]?.focus();
    else if (key === 'Home') buttons[0]?.focus();
    else if (key === 'End') buttons.at(-1)?.focus();
    else if (!path) return;
    else if (key === ' ') selectEntry(path, event, true);
    else if (key === 'ContextMenu' || (event.shiftKey && key === 'F10'))
      button.closest('.tree-row')?.querySelector<HTMLButtonElement>('.tree-action')?.click();
    else if (key === 'ArrowRight') {
      if (button.getAttribute('aria-expanded') === 'false') toggle(path);
      else if (button.getAttribute('aria-expanded') === 'true')
        button
          .closest('li')
          ?.querySelector<HTMLButtonElement>(':scope > ul > li > .tree-row > .tree-main')
          ?.focus();
    } else if (key === 'ArrowLeft') {
      if (expandedDirectories.has(path)) toggle(path);
      else if (path !== explorer.treeRoot) findRow(dirname(path))?.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });
  treeContextMenu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      const path = explorer.contextEntry?.path;
      closeMenu();
      ((path && findRow(path)) || current() || byId('multiSelectButton')).focus();
      if (event.key === 'Escape') event.preventDefault();
      event.stopPropagation();
      return;
    }
    const items = [
      ...treeContextMenu.querySelectorAll<HTMLButtonElement>('button:not(:disabled):not([hidden])')
    ];
    const index = items.findIndex((button) => button === document.activeElement);
    if (event.key === 'ArrowDown') items[(index + 1) % items.length]?.focus();
    else if (event.key === 'ArrowUp') items.at(index - 1)?.focus();
    else if (event.key === 'Home') items[0]?.focus();
    else if (event.key === 'End') items.at(-1)?.focus();
    else return;
    event.preventDefault();
  });
}
