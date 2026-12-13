import { byId, utilityBody, utilityDialog } from './dom.js';
import { WorkbenchIcons } from './icons.js';
import { desktop, explorer } from './state.js';
import { iconButton, openUtility } from './ui.js';

// Keep a separate list of visits so a new branch only discards the forward stack.
let trail = ['/'];
let cursor = 0;
let recent = ['/'];

export function clearHistory() {
  trail = ['/'];
  recent = ['/'];
  cursor = 0;
  if (utilityBody.querySelector('.directory-list')) {
    utilityDialog.close();
    utilityBody.replaceChildren();
  }
}

export function historyTarget(step: -1 | 1) {
  return trail[cursor + step];
}

export function recordVisit(path: string, step?: -1 | 1) {
  if (step) cursor += step;
  else if (path !== trail[cursor]) {
    trail.splice(cursor + 1, Infinity, path);
    if (trail.length > 50) trail.shift();
    cursor = trail.length - 1;
  }
  recent = [path, ...recent.filter((item) => item !== path)].slice(0, 16);
}

export function showLocations(open: (path: string) => void, toggle: (path: string) => void) {
  openUtility('最近目录与收藏');
  const list = document.createElement('div');
  list.className = 'directory-list';
  utilityBody.append(list);
  desktop.utilityCleanup = () => list.remove();

  function section(title: string, paths: string[], hint: string, favorites: boolean) {
    const heading = document.createElement('h3');
    heading.textContent = title;
    list.append(heading);
    if (!paths.length) {
      const empty = document.createElement('p');
      empty.textContent = hint;
      list.append(empty);
    }
    for (const path of paths) {
      const row = document.createElement('div');
      const button = document.createElement('button');
      button.type = 'button';
      button.title = path;
      button.setAttribute('aria-label', '打开目录 ' + path);
      if (path === explorer.currentCwd) button.setAttribute('aria-current', 'location');
      const label = document.createElement('span');
      label.textContent = path;
      button.append(WorkbenchIcons(favorites ? 'star' : 'directory'), label);
      button.addEventListener('click', () => {
        utilityDialog.close();
        open(path);
      });
      row.append(button);
      if (favorites) {
        const remove = iconButton('close', '取消收藏 ' + path, () => {
          const next = row.nextElementSibling ?? row.previousElementSibling;
          toggle(path);
          row.remove();
          if (!explorer.bookmarkPaths.length) render();
          (next?.querySelector('button') ?? list.querySelector('button') ?? byId('utilityClose')).focus();
        });
        row.append(remove);
      }
      list.append(row);
    }
  }

  function render() {
    list.replaceChildren();
    section('最近目录 · 仅本页', recent.slice(1), '访问其他目录后，可在这里快速返回。', false);
    section('收藏 · 此浏览器', [...explorer.bookmarkPaths].reverse(), '点击路径栏的星标，收藏当前目录。', true);
  }

  render();
  list.querySelector('button')?.focus();
  list.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = [...list.querySelectorAll<HTMLButtonElement>('div > button:first-child')];
    const index = buttons.findIndex((button) => button.parentElement?.contains(document.activeElement));
    buttons.at((index + (event.key === 'ArrowDown' ? 1 : -1)) % buttons.length)?.focus();
    event.preventDefault();
  });
}
