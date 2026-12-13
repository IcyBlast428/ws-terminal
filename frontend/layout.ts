import { WorkbenchIcons } from './icons.js';
import { dismissDrawer, narrowScreen, refreshSidebar } from './sidebar.js';
import { refreshKeys } from './terminal-keys.js';
export { setExplorerHidden } from './sidebar.js';
import {
  byId,
  connectButton,
  createDirectoryButton,
  createFileButton,
  disconnectButton,
  explorerResizer,
  layoutRoot,
  logoutButton,
  refreshTreeButton,
  workspaceEl
} from './dom.js';
import { updateSelectionControls } from './selection.js';
import {
  appearance,
  authState,
  desktop,
  explorer,
  groups,
  pendingFsRequests,
  recentFiles,
  tabs
} from './state.js';
import { activeTabInGroup, focusedTab, focusedTerminal, groupTabs, occupiedTerminalCount } from './tabs.js';
import { fitTerminal, scheduleFitAllVisibleTerminals } from './terminal-display.js';
import type { FileTab, Group, Tab, TerminalTab } from './types.js';
import { iconButton, notifyError, setStatus } from './ui.js';
import { restoreFocus, scheduleWorkspaceSave, toggleFocus } from './workspace.js';

interface LayoutActions {
  beginTabDrag(event: PointerEvent, tab: Tab, item: HTMLElement): void;
  confirmFileClose(tab: FileTab): Promise<void>;
  createTerminal(group: Group): void;
  renameTerminal(tab: TerminalTab): void;
  confirmTerminalClose(tab: TerminalTab): void;
  updateSessionViews(): void;
  openLayoutMenu(group: Group): void;
  toggleDock(group: Group): void;
  updateDockButtons(): void;
}

let actions: LayoutActions;

export function configureLayout(callbacks: LayoutActions) {
  actions = callbacks;
}

function explorerWidthLimits() {
  const available = workspaceEl.clientWidth || window.innerWidth;
  return {
    min: 215,
    max: narrowScreen.matches ? 640 : Math.max(215, Math.min(640, available - 280))
  };
}

export function setExplorerWidth(value: number, persist = true) {
  const limits = explorerWidthLimits();
  appearance.explorerWidth = Math.max(limits.min, Math.min(limits.max, Math.round(value)));
  workspaceEl.style.setProperty('--explorer-width', `${appearance.explorerWidth}px`);
  explorerResizer.setAttribute('aria-valuemin', String(limits.min));
  explorerResizer.setAttribute('aria-valuemax', String(limits.max));
  explorerResizer.setAttribute('aria-valuenow', String(appearance.explorerWidth));
  if (persist) {
    try {
      localStorage.setItem('ws-terminal-explorer-width', String(appearance.explorerWidth));
    } catch {
      // Explorer width persistence is optional.
    }
  }
  scheduleFitAllVisibleTerminals();
}

export function updateControls() {
  const terminal = focusedTerminal();
  const needsLogin = authState.config.authRequired && !authState.authenticated;
  connectButton.hidden = authState.authenticated && (!terminal || Boolean(terminal.socket));
  connectButton.disabled = false;
  connectButton.textContent = needsLogin ? '重新登录' : '重新连接';
  disconnectButton.disabled = !terminal || !terminal.socket;
  logoutButton.hidden = !authState.config.authRequired || !authState.authenticated;
  logoutButton.disabled = authState.loggingOut;
  const canManageFiles = Boolean(authState.authenticated && explorer.currentCwd);
  createFileButton.disabled = !canManageFiles;
  createDirectoryButton.disabled = !canManageFiles;
  refreshTreeButton.disabled = !canManageFiles;
  for (const id of ['uploadButton', 'sessionsButton', 'auditButton', 'draftsButton'])
    byId<HTMLButtonElement>(id).disabled = !authState.authenticated;
  byId<HTMLButtonElement>('saveAllButton').disabled =
    !authState.authenticated ||
    ![...tabs.values()].some((tab) => tab.type === 'file' && tab.dirty && !tab.saving);
  updateSelectionControls();
  const terminalLimitReached = occupiedTerminalCount() >= authState.config.maxSessions;
  for (const group of groups.values()) {
    group.newTerminalButton.disabled = !authState.authenticated || terminalLimitReached;

    group.placeholder.hidden = groupTabs(group).length > 0;
  }
  byId<HTMLButtonElement>('newSession').disabled = !authState.authenticated || terminalLimitReached;
  byId('locateCwd').hidden = !terminal?.cwd || !authState.authenticated;
  byId('tabCount').textContent = String(tabs.size);
  byId('hostDot').classList.toggle('online', authState.authenticated);
  byId('shellDetails').textContent = terminal?.connected ? terminal.term.cols + ' × ' + terminal.term.rows : '';
  refreshSidebar();
  refreshKeys();
  actions.updateDockButtons();
  actions.updateSessionViews();
}

export function createGroup(attach = true) {
  const id = `group-${++desktop.groupCounter}`;
  const element = document.createElement('section');
  element.className = 'split-group';
  element.dataset.groupId = id;
  const strip = document.createElement('div');
  strip.className = 'tab-strip';
  const tabsElement = document.createElement('div');
  tabsElement.className = 'tabs';
  tabsElement.setAttribute('role', 'tablist');
  tabsElement.setAttribute('aria-label', '已打开的终端和文件');
  const newTerminalButton = document.createElement('button');
  newTerminalButton.type = 'button';
  newTerminalButton.className = 'new-terminal-button';
  newTerminalButton.append(WorkbenchIcons('plus'));
  newTerminalButton.title = '新建终端';
  newTerminalButton.setAttribute('aria-label', '新建终端');
  if (groups.size === 0) {
    newTerminalButton.id = 'newTerminalButton';
  }
  strip.append(tabsElement, newTerminalButton);
  const maximize = iconButton('maximize', '专注当前分屏', () => toggleFocus(group));
  maximize.classList.add('group-maximize');
  const dock = iconButton('dock', '在下方显示终端', () => actions.toggleDock(group));
  dock.classList.add('group-dock');
  const options = iconButton('more', '标签与分屏', () => actions.openLayoutMenu(group));
  options.classList.add('group-options');
  strip.append(dock, maximize, options);
  const content = document.createElement('div');
  content.className = 'group-content';
  const panes = document.createElement('div');
  panes.className = 'panes';
  const placeholder = document.createElement('div');
  placeholder.className = 'group-placeholder';
  placeholder.textContent = '未登录';
  panes.append(placeholder);
  const dropLayer = document.createElement('div');
  dropLayer.className = 'drop-layer';
  dropLayer.hidden = true;
  const dropPreview = document.createElement('div');
  dropPreview.className = 'drop-preview';
  dropLayer.append(dropPreview);
  content.append(panes, dropLayer);
  element.append(strip, content);
  const group: Group = {
    id,
    element,
    content,
    tabsElement,
    panes,
    placeholder,
    dropLayer,
    dropPreview,
    newTerminalButton,
    maximize,
    activeTabId: null
  };
  groups.set(id, group);
  newTerminalButton.addEventListener('click', () => actions.createTerminal(group));
  element.addEventListener('pointerdown', () => focusGroup(group));
  element.addEventListener('focusin', () => focusGroup(group));
  if (attach) {
    layoutRoot.append(element);
  }
  updateControls();
  return group;
}

export function focusGroup(group: Group | null | undefined) {
  if (!group || !groups.has(group.id)) {
    return;
  }
  desktop.focusedGroupId = group.id;
  for (const candidate of groups.values()) {
    candidate.element.classList.toggle('focused', candidate.id === group.id);
  }
  const tab = activeTabInGroup(group);
  if (!tab) {
    setStatus(
      authState.authenticated ? 'pending' : 'offline',
      authState.authenticated ? '等待打开终端或文件' : '需要访问令牌'
    );
  } else if (tab.type === 'terminal') {
    if (tab.connected) {
      setStatus('ready', `${tab.shell || 'shell'} · ${tab.cwd || ''}`);
    } else if (tab.socket) {
      setStatus('pending', 'Terminal 连接中');
    } else {
      setStatus('offline', 'Terminal 已断开');
    }
  } else {
    setStatus(tab.error ? 'offline' : 'ready', `文本文件 · ${tab.path}`);
  }
  updateControls();
}

export function activateTab(tabId: string) {
  const tab = tabs.get(tabId);
  const group = tab ? groups.get(tab.groupId) : null;
  if (!tab || !group) {
    return;
  }
  if (desktop.focusMode && desktop.focusMode.groupId !== group.id) restoreFocus();
  dismissDrawer();
  group.activeTabId = tabId;
  for (const candidate of groupTabs(group)) {
    const active = candidate.id === tabId;
    candidate.tabEl.classList.toggle('active', active);
    candidate.selectEl.setAttribute('aria-selected', String(active));
    candidate.pane.classList.toggle('active', active);
  }
  group.placeholder.hidden = true;
  focusGroup(group);
  if (tab.type === 'file') tab.deferred?.reveal();
  if (!desktop.restoringLayout) tab.tabEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  focusTabAfterLayout(tab);
  scheduleWorkspaceSave();
}

export function focusTabAfterLayout(tab: Tab) {
  const previous = document.activeElement;
  requestAnimationFrame(() => {
    // A newer click, tab switch or close takes precedence over this frame's focus request.
    if (focusedTab() !== tab) return;
    if (tab.type === 'terminal') fitTerminal(tab);
    if (document.activeElement !== previous) return;
    if (tab.type === 'terminal') tab.term.focus();
    else if (tab.viewer === 'text' && !tab.editor.hidden && !tab.editor.contains(previous)) tab.editor.focus();
  });
}

function refreshGroup(group: Group) {
  const candidates = groupTabs(group);
  if (!candidates.length) {
    group.activeTabId = null;
    group.placeholder.hidden = false;
    return;
  }
  if (!candidates.some((tab) => tab.id === group.activeTabId)) {
    group.activeTabId = candidates[0].id;
  }
  for (const candidate of candidates) {
    const active = candidate.id === group.activeTabId;
    candidate.tabEl.classList.toggle('active', active);
    candidate.selectEl.setAttribute('aria-selected', String(active));
    candidate.pane.classList.toggle('active', active);
    if (active && candidate.type === 'file') candidate.deferred?.reveal();
  }
  group.placeholder.hidden = true;
}

export function makeTabChrome(tab: Tab) {
  const group = groups.get(tab.groupId);
  if (!group) throw new Error('Missing group for tab ' + tab.id);
  const item = tab.tabEl;
  item.className = 'tab-item';
  item.dataset.tabId = tab.id;
  item.dataset.kind = tab.type;
  const glyph = WorkbenchIcons(tab.type === 'terminal' ? 'terminal' : 'text');
  glyph.classList.add('tab-glyph');
  glyph.addEventListener('click', () => activateTab(tab.id));
  const select = tab.selectEl;
  select.type = 'button';
  select.className = 'tab-select';
  select.textContent = tab.title;
  select.title = tab.type === 'file' ? tab.path : tab.title;
  select.setAttribute('role', 'tab');
  select.setAttribute('aria-selected', 'false');
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'tab-close';
  close.append(WorkbenchIcons('close'));
  close.title = `关闭 ${tab.title}`;
  close.setAttribute('aria-label', `关闭 ${tab.title}`);
  select.addEventListener('click', () => activateTab(tab.id));
  if (tab.type === 'terminal') select.addEventListener('dblclick', () => actions.renameTerminal(tab));
  select.addEventListener('pointerdown', (event) => actions.beginTabDrag(event, tab, item));
  // Touch owns horizontal tab scrolling. A hold exposes the same moves as the keyboard.
  let hold: number | undefined;
  const cancelHold = () => window.clearTimeout(hold);
  select.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'touch') return;
    cancelHold();
    hold = window.setTimeout(() => {
      const owner = groups.get(tab.groupId);
      if (!owner || !tabs.has(tab.id)) return;
      activateTab(tab.id);
      actions.openLayoutMenu(owner);
    }, 480);
  });
  for (const name of ['pointerup', 'pointercancel', 'pointerleave']) select.addEventListener(name, cancelHold);
  close.addEventListener('click', (event) => {
    event.stopPropagation();
    closeTab(tab.id);
  });
  item.append(glyph, select, close);
  group.tabsElement.append(item);
}

function firstGroupIn(element: Element | null): Group | null {
  if (!element) {
    return null;
  }
  if (element.classList?.contains('split-group')) {
    return groups.get(element.getAttribute('data-group-id') || '') || null;
  }
  return firstGroupIn(element.querySelector('.split-group'));
}

export function collapseEmptyGroup(group: Group) {
  if (!group || groupTabs(group).length || groups.size <= 1) {
    return;
  }
  const split = group.element.parentElement;
  if (!split?.classList.contains('split-layout')) {
    return;
  }
  const sibling = [...split.children].find(
    (child) => child !== group.element && !child.classList.contains('split-divider')
  );
  const parent = split.parentElement;
  if (!parent || !sibling) return;
  parent.replaceChild(sibling, split);
  groups.delete(group.id);
  if (desktop.focusedGroupId === group.id) {
    const replacement = firstGroupIn(sibling);
    if (replacement) {
      focusGroup(replacement);
    }
  }
}

export function moveTabToGroup(tabId: string, destination: Group, collapseSource = true) {
  const tab = tabs.get(tabId);
  const source = tab ? groups.get(tab.groupId) : null;
  if (!tab || !source || !destination) {
    return;
  }
  if (groups.get(destination.id) !== destination) {
    notifyError(new Error('目标分屏已关闭，请重新选择'));
    return;
  }
  if (source.id === destination.id) {
    activateTab(tab.id);
    return;
  }
  tab.groupId = destination.id;
  destination.tabsElement.append(tab.tabEl);
  destination.panes.append(tab.pane);
  if (source.activeTabId === tab.id) {
    source.activeTabId = null;
  }
  refreshGroup(source);
  refreshGroup(destination);
  activateTab(tab.id);
  if (collapseSource) {
    collapseEmptyGroup(source);
  }
  scheduleFitAllVisibleTerminals();
  scheduleWorkspaceSave();
}

export function closeTab(tabId: string, force = false, { endTerminal = true } = {}) {
  const tab = tabs.get(tabId);
  if (!tab) {
    return false;
  }
  if (!force && tab.type === 'terminal' && endTerminal && !tab.processExited) {
    actions.confirmTerminalClose(tab);
    return false;
  }
  if (!force && tab.type === 'file' && (tab.dirty || tab.saving)) {
    if (!tab.closePending) actions.confirmFileClose(tab);
    return false;
  }
  const group = groups.get(tab.groupId);
  const wasFocused = desktop.focusedGroupId === group?.id;
  if (group && desktop.focusMode?.groupId === group.id && groupTabs(group).length === 1) restoreFocus();
  if (tab.type === 'file' && !authState.loggingOut && !tab.deleted) {
    const previous = recentFiles.indexOf(tab.path);
    if (previous >= 0) recentFiles.splice(previous, 1);
    recentFiles.unshift(tab.path);
    recentFiles.splice(20);
  }
  tabs.delete(tab.id);
  tab.tabEl.remove();
  tab.pane.remove();
  if (tab.type === 'terminal') {
    tab.closed = true;
    clearTimeout(tab.reconnectTimer);
    // The session manager handles explicit termination with the attachment version.
    // Releasing a local view only detaches its own socket.
    tab.resizeObserver.disconnect();
    tab.socket?.close();
    tab.term.dispose();
  } else {
    tab.deferred?.cancel?.();
    tab.deferred = undefined;
    clearTimeout(tab.draftTimer);
    clearTimeout(tab.previewTimer);
    tab.previewController?.abort();
    tab.previewCleanup?.();
    tab.editor.destroy?.();
    for (const [requestId, request] of pendingFsRequests) {
      if (request.kind !== 'mutation' && request.tabId === tab.id) {
        if (request.kind === 'read') request.controller.abort();
        clearTimeout(request.timeout);
        pendingFsRequests.delete(requestId);
      }
    }
  }
  if (!group) return true;
  if (group.activeTabId === tab.id) {
    group.activeTabId = null;
  }
  refreshGroup(group);
  collapseEmptyGroup(group);
  if (wasFocused && groups.has(group.id)) focusGroup(group);
  updateControls();
  scheduleWorkspaceSave();
  return true;
}
