import { byId, fileExplorerEl, sidebarToggleButton, workspaceEl, treeContextMenu } from './dom.js';
import { WorkbenchIcons } from './icons.js';
import { focusedTerminal } from './tabs.js';
import { basename } from './paths.js';
import { appearance, authState, desktop, recentFiles, tabs } from './state.js';
import { scheduleFitAllVisibleTerminals } from './terminal-display.js';

export const narrowScreen = matchMedia('(max-width: 740px)');
const sidebarKey = 'ws-terminal-side-panel';
let pendingDock: string | null = null;

export function chooseDockFile(id: string) {
  showPanel('files');
  pendingDock = id;
  byId('pairHint').hidden = false;
}

export function takeDockTarget() {
  const id = pendingDock;
  if (id) {
    pendingDock = null;
    byId('pairHint').hidden = true;
  }
  return id;
}

let desktopHidden = false;
let recentKey = '';

export function setExplorerHidden(hidden: boolean) {
  if (!narrowScreen.matches) desktopHidden = hidden;
  workspaceEl.classList.toggle('explorer-hidden', hidden);
  fileExplorerEl.setAttribute('aria-hidden', String(hidden));
  sidebarToggleButton.setAttribute('aria-expanded', String(!hidden));
  sidebarToggleButton.title = hidden ? '显示侧栏' : '隐藏侧栏';
  sidebarToggleButton.setAttribute('aria-label', sidebarToggleButton.title);
  if (hidden) {
    treeContextMenu.hidden = true;
    takeDockTarget();
  }
  for (const area of document.querySelectorAll<HTMLElement>('.workbench, .status-bar, .terminal-keys')) {
    area.inert = narrowScreen.matches && !hidden;
  }
  scheduleFitAllVisibleTerminals();
}

export function dismissDrawer() {
  if (narrowScreen.matches && !desktop.restoringLayout && !workspaceEl.classList.contains('explorer-hidden'))
    setExplorerHidden(true);
}

export function showPanel(panel: 'sessions' | 'files', reveal = true) {
  for (const id of ['sessions', 'files']) {
    byId(id + 'Switch').setAttribute('aria-pressed', String(panel === id));
    byId(id + 'Panel').hidden = panel !== id;
  }
  if (panel === 'sessions') {
    treeContextMenu.hidden = true;
    takeDockTarget();
  }
  if (reveal) {
    setExplorerHidden(false);
    try {
      localStorage.setItem(sidebarKey, panel);
    } catch {
      /* Preferences are optional. */
    }
  }
}

export function refreshSidebar() {
  if (pendingDock && pendingDock !== focusedTerminal()?.id) takeDockTarget();
  const paths = authState.authenticated
    ? [
        ...new Set([
          ...[...tabs.values()]
            .filter((tab) => tab.type === 'file')
            .map((tab) => tab.path)
            .reverse(),
          ...recentFiles
        ])
      ].slice(0, 10)
    : [];
  const key = JSON.stringify(paths);
  if (key === recentKey) return;
  recentKey = key;
  const list = byId('recentList');
  list.replaceChildren();
  if (!paths.length) {
    const hint = document.createElement('div');
    hint.className = 'recent-empty';
    hint.textContent = '打开的文件会显示在这里';
    list.append(hint);
  }
  for (const path of paths) {
    const button = document.createElement('button');
    const name = document.createElement('span');
    name.textContent = basename(path);
    button.title = path;
    button.setAttribute('aria-label', '打开 ' + path);
    button.dataset.recent = path;
    const icon = /\.(conf|yaml|yml|toml|ini)$/i.test(path)
      ? 'config'
      : /\.(json|[jt]sx?|py|sh|css)$/i.test(path)
        ? 'code'
        : 'text';
    button.append(WorkbenchIcons(icon), name);
    list.append(button);
  }
}

export function setupSidebar(
  open: (path: string) => unknown,
  resize: (width: number, persist: boolean) => void
) {
  let panel: 'files' | 'sessions' = 'sessions';
  try {
    if (localStorage.getItem(sidebarKey) === 'files') panel = 'files';
  } catch {
    /* Start with sessions. */
  }
  showPanel(panel, false);
  setExplorerHidden(narrowScreen.matches);
  byId('cancelPair').addEventListener('click', takeDockTarget);
  byId('sessionsSwitch').addEventListener('click', () => showPanel('sessions'));
  for (const id of ['filesSwitch', 'browseFiles']) byId(id).addEventListener('click', () => showPanel('files'));
  byId('recentList').addEventListener('click', (event) => {
    const path = (event.target as Element).closest<HTMLElement>('[data-recent]')?.dataset.recent;
    if (path && authState.authenticated) open(path);
  });
  byId('drawerShade').addEventListener('click', dismissDrawer);
  narrowScreen.addEventListener('change', () => {
    setExplorerHidden(narrowScreen.matches || desktopHidden);
    resize(appearance.explorerWidth, false);
    byId('layoutRoot')
      .querySelector<HTMLElement>('.focused .tab-item.active')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  fileExplorerEl.addEventListener('keydown', (event) => {
    if (
      event.defaultPrevented ||
      event.key !== 'Escape' ||
      !treeContextMenu.hidden ||
      document.querySelector('dialog[open]')
    )
      return;
    if (pendingDock) {
      takeDockTarget();
      event.preventDefault();
      return;
    }
    if (narrowScreen.matches) {
      dismissDrawer();
      sidebarToggleButton.focus();
    }
  });
}
