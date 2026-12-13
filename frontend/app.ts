import { showTerminalSearch } from './terminal-search.js';
import { setupChrome } from './chrome.js';
import { setupSidebar, narrowScreen, takeDockTarget } from './sidebar.js';
import { setupTerminalKeys } from './terminal-keys.js';
import { onFileOpen, openLayoutMenu, updateDockButtons, toggleDock, locateTerminal } from './pane-actions.js';
import { onSessionExpired } from './http.js';
import { runCommand, showCommands, showSettings, showTabOverview } from './commands.js';
import {
  completePath,
  setupExplorer,
  resetDirectoryNavigation,
  hideTreeContextMenu,
  onFileSelected,
  loadDirectory,
  navigateDirectory,
  renderBookmarks,
  renderDirectoryTree,
  toggleBookmark
} from './directory.js';
import { confirmFileClose, saveAllFiles } from './documents.js';
import {
  byId,
  connectButton,
  createDirectoryButton,
  createFileButton,
  decreaseFontButton,
  deleteCancelButton,
  deleteDialog,
  deleteDialogError,
  deleteForm,
  directoryTreeEl,
  disconnectButton,
  entryCancelButton,
  entryDialog,
  entryDialogError,
  entryForm,
  entryNameInput,
  explorerResizer,
  increaseFontButton,
  layoutRoot,
  logoutButton,
  pathInput,
  refreshTreeButton,
  sidebarToggleButton,
  titleEl,
  treeContextMenu,
  treeFilter,
  uploadInput,
  utilityDialog,
  workspaceEl
} from './dom.js';
import { flushDraft, showDrafts } from './drafts.js';
import { beginTabDrag, cancelTabDrag } from './drag.js';
import { WorkbenchIcons } from './icons.js';
import { openFile, showOpenAs } from './file-view.js';
import { checkExternalFiles, showHistory } from './history.js';
import {
  closeTab,
  configureLayout,
  createGroup,
  focusGroup,
  setExplorerHidden,
  setExplorerWidth,
  updateControls
} from './layout.js';
import { batchFiles, openDeleteDialog, openEntryDialog, sendMutation, setFileClipboard } from './mutations.js';
import { updateSelectionControls, visibleEntryPaths } from './selection.js';
import { dirname, validateEntryName } from './paths.js';
import { connect, initializeFilesystemTree, logout, showAudit, showAuthentication } from './session.js';
import { applyPreferences, setTreeFontSize } from './settings.js';
import {
  appearance,
  authState,
  desktop,
  directoryCache,
  documentsState,
  expandedDirectories,
  explorer,
  selectedEntries,
  tabs
} from './state.js';
import { focusedGroup, focusedTab, focusedTerminal } from './tabs.js';
import { scheduleFitAllVisibleTerminals, setTerminalFontSize } from './terminal-display.js';
import {
  setupSessionViews,
  confirmTerminalClose,
  updateSessionViews,
  createTerminal,
  renameTerminal,
  showSessions
} from './terminal.js';
import { calculateSize, downloadFile, showProperties, uploadFiles } from './transfers.js';
import { copyText, notifyError, setStatus } from './ui.js';
import { saveWorkspace, positionFocusedGroup, restoreFocus } from './workspace.js';

configureLayout({
  showTerminalSearch,
  beginTabDrag,
  confirmFileClose,
  createTerminal,
  renameTerminal,
  confirmTerminalClose,
  updateSessionViews,
  openLayoutMenu,
  toggleDock,
  updateDockButtons
});
const filesPanel = byId('filesPanel');
const openFromSidebar = (path: string) => onFileOpen(takeDockTarget(), openFile(path));
onFileSelected(openFromSidebar);
byId('newSession').addEventListener('click', () => createTerminal());
byId('openTabs').addEventListener('click', showTabOverview);
byId('compactSettings').addEventListener('click', () => showSettings());
byId('locateCwd').addEventListener('click', locateTerminal);
onSessionExpired(() => {
  authState.authenticated = false;
  resetDirectoryNavigation();
  if (utilityDialog.open && utilityDialog.querySelector('#pickerList')) {
    utilityDialog.close();
    byId('utilityBody').replaceChildren();
  }
  updateControls();
  setStatus('pending', '登录已过期');
  showAuthentication();
});

try {
  explorer.bookmarkPaths = JSON.parse(localStorage.getItem('ws-terminal-bookmarks') || '[]').filter(
    (value: unknown) => typeof value === 'string' && value.startsWith('/')
  );
} catch {}

try {
  const savedFontSize = Number.parseInt(localStorage.getItem('ws-terminal-font-size') || '', 10);
  if (Number.isInteger(savedFontSize) && savedFontSize >= 10 && savedFontSize <= 24) {
    appearance.terminalFontSize = savedFontSize;
  }
} catch {
  // Font size persistence is optional.
}

try {
  const savedFileFontSize = Number.parseInt(localStorage.getItem('ws-terminal-file-font-size') || '', 10);
  if (Number.isInteger(savedFileFontSize) && savedFileFontSize >= 10 && savedFileFontSize <= 28) {
    appearance.fileFontSize = savedFileFontSize;
  }
} catch {
  // Font size persistence is optional.
}

try {
  const savedTreeFontSize = Number.parseInt(localStorage.getItem('ws-terminal-tree-font-size') || '', 10);
  if (Number.isInteger(savedTreeFontSize) && savedTreeFontSize >= 12 && savedTreeFontSize <= 22) {
    appearance.treeFontSize = savedTreeFontSize;
  }
  const savedExplorerWidth = Number.parseInt(localStorage.getItem('ws-terminal-explorer-width') || '', 10);
  if (Number.isInteger(savedExplorerWidth) && savedExplorerWidth >= 180 && savedExplorerWidth <= 640) {
    appearance.explorerWidth = savedExplorerWidth;
  }
} catch {
  // Explorer preferences are optional.
}

connectButton.addEventListener('click', connect);

byId<HTMLButtonElement>('authCloseButton').addEventListener('click', () =>
  byId<HTMLDialogElement>('authDialog').close()
);

byId<HTMLDialogElement>('authDialog').addEventListener('close', () => {
  if (byId<HTMLDialogElement>('authDialog').open) return;
  authState.reauthUI?.clear();
  authState.reauthUI = null;
  byId('reauthMount').replaceChildren();
});

disconnectButton.addEventListener('click', () => {
  const terminal = focusedTerminal();
  if (terminal) {
    closeTab(terminal.id);
  }
});

logoutButton.addEventListener('click', logout);

decreaseFontButton.addEventListener('click', () => setTerminalFontSize(appearance.terminalFontSize - 1));

increaseFontButton.addEventListener('click', () => setTerminalFontSize(appearance.terminalFontSize + 1));

refreshTreeButton.addEventListener('click', () => loadDirectory(explorer.currentCwd, true));

createFileButton.addEventListener('click', () => openEntryDialog('create-file', explorer.currentCwd));

createDirectoryButton.addEventListener('click', () => openEntryDialog('create-directory', explorer.currentCwd));

treeContextMenu.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('button[data-action]');
  if (!button || !explorer.contextEntry) {
    return;
  }
  const entry = explorer.contextEntry;
  const action = button.dataset.action || '';
  const paths = selectedEntries.has(entry.path) ? [...selectedEntries] : [entry.path];
  if (action === 'create-file' || action === 'create-directory') {
    openEntryDialog(action, entry.path);
  } else if (action === 'rename') {
    openEntryDialog('rename', entry.path);
  } else if (action === 'open-as') {
    hideTreeContextMenu();
    showOpenAs(entry);
  } else if (action === 'delete') {
    if (
      paths.length > 1 ||
      [...tabs.values()].some(
        (tab) =>
          tab.type === 'file' && tab.dirty && (tab.path === entry.path || tab.path.startsWith(`${entry.path}/`))
      )
    ) {
      hideTreeContextMenu();
      batchFiles('delete', paths).catch(notifyError);
    } else openDeleteDialog(entry);
  } else if (action === 'copy' || action === 'cut') {
    hideTreeContextMenu();
    setFileClipboard(action === 'cut' ? 'move' : 'copy', paths);
  } else if (action === 'paste') {
    hideTreeContextMenu();
    if (explorer.fileClipboard)
      batchFiles(explorer.fileClipboard.operation, [...explorer.fileClipboard.paths], entry.path).catch(
        notifyError
      );
  } else if (action === 'duplicate') {
    hideTreeContextMenu();
    batchFiles('duplicate', paths).catch(notifyError);
  } else if (action === 'copy-path') {
    hideTreeContextMenu();
    copyText(entry.path);
  } else if (action === 'terminal') {
    hideTreeContextMenu();
    createTerminal(focusedGroup(), null, entry.type === 'directory' ? entry.path : dirname(entry.path));
  } else if (action === 'download') {
    hideTreeContextMenu();
    downloadFile(entry.path);
  } else if (action === 'history') {
    hideTreeContextMenu();
    showHistory(entry.path).catch(notifyError);
  } else if (action === 'bookmark') {
    hideTreeContextMenu();
    toggleBookmark(entry.path);
  } else if (action === 'properties') {
    hideTreeContextMenu();
    showProperties(entry.path).catch(notifyError);
  } else if (action === 'size') {
    hideTreeContextMenu();
    calculateSize(entry.path).catch((error) => {
      if (error.name !== 'AbortError') notifyError(error);
    });
  }
});

document.addEventListener('pointerdown', (event) => {
  if (!treeContextMenu.hidden && !treeContextMenu.contains(event.target as Node)) {
    hideTreeContextMenu();
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && desktop.tabDrag) {
    cancelTabDrag();
  }
});

document.addEventListener(
  'keydown',
  (event) => {
    if (authState.loggingOut || event.isComposing || event.getModifierState?.('AltGraph')) return;
    const dialogOpen = Boolean(document.querySelector('dialog[open]'));
    const modifier = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    let command;
    if (!dialogOpen && modifier && event.shiftKey && !event.altKey && key === 'p') {
      event.preventDefault();
      event.stopImmediatePropagation();
      showCommands();
      return;
    }
    if (
      !dialogOpen &&
      modifier &&
      event.shiftKey &&
      !event.altKey &&
      key === 'f' &&
      focusedTerminal() &&
      !(event.target as Element).closest('#fileExplorer')
    )
      command = 'terminal.search';
    if (!dialogOpen && modifier && event.altKey && !event.shiftKey)
      command = {
        t: 'terminal.new',
        arrowleft: 'tab.previous',
        arrowright: 'tab.next',
        e: 'tab.last',
        '[': 'folder.back',
        ']': 'folder.forward',
        s: 'file.save-all',
        l: 'folder.path',
        p: 'view.tabs',
        m: 'view.focus',
        b: 'view.sidebar',
        w: 'tab.close'
      }[key];
    if (
      !dialogOpen &&
      modifier &&
      event.shiftKey &&
      !event.altKey &&
      key === 's' &&
      focusedTab()?.type === 'file'
    )
      command = 'file.save-as';
    if (!dialogOpen && modifier && !event.shiftKey && !event.altKey && key === ',') command = 'view.settings';
    if (
      !dialogOpen &&
      modifier &&
      !event.shiftKey &&
      !event.altKey &&
      key === 's' &&
      focusedTab()?.type === 'file' &&
      !(appearance.preferences.keymap === 'emacs' && (event.target as Element).closest('.file-editor'))
    )
      command = 'file.save';
    if ((command === 'tab.close' || command === 'tab.last') && event.repeat) {
      event.preventDefault();
      return;
    }
    if (command) {
      event.preventDefault();
      event.stopImmediatePropagation();
      runCommand(command);
      return;
    }
    if (
      !dialogOpen &&
      event.key === 'Escape' &&
      desktop.focusMode &&
      !desktop.tabDrag &&
      treeContextMenu.hidden &&
      byId('toolsMenu').hidden &&
      !(event.target as Element).closest(
        '.terminal-pane,.file-editor,#fileExplorer, input,textarea,select,[contenteditable]'
      )
    ) {
      event.preventDefault();
      restoreFocus();
    }
  },
  { capture: true }
);

filesPanel.addEventListener('keydown', (event) => {
  if (
    !(event.target instanceof Element) ||
    event.target.matches('textarea, select, input:not([type="checkbox"])') ||
    event.isComposing ||
    document.querySelector('dialog[open]')
  )
    return;
  const key = event.key.toLowerCase();
  const modifier = event.ctrlKey || event.metaKey;
  let action;
  if (modifier && !event.altKey && !event.shiftKey) {
    if (key === 'c') action = () => setFileClipboard('copy');
    if (key === 'x') action = () => setFileClipboard('move');
    const clipboard = explorer.fileClipboard;
    if (key === 'v' && clipboard) action = () => batchFiles(clipboard.operation, [...clipboard.paths]);
    if (key === 'a')
      action = () => {
        for (const value of visibleEntryPaths()) selectedEntries.add(value);
        updateSelectionControls();
      };
  }
  if (!modifier && key === 'delete') action = () => batchFiles('delete');
  if (action) {
    event.preventDefault();
    event.stopPropagation();
    Promise.resolve().then(action).catch(notifyError);
  }
});

entryCancelButton.addEventListener('click', () => {
  entryDialog.close();
  explorer.entryDialogState = null;
});

entryForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!explorer.entryDialogState) {
    return;
  }
  const name = entryNameInput.value.trim();
  const error = validateEntryName(name);
  if (error) {
    entryDialogError.textContent = error;
    return;
  }
  entryDialogError.textContent = '';
  sendMutation(explorer.entryDialogState.operation, explorer.entryDialogState.path, name);
});

deleteCancelButton.addEventListener('click', () => {
  deleteDialog.close();
  explorer.deleteDialogState = null;
});

deleteForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (explorer.deleteDialogState) {
    deleteDialogError.textContent = '';
    sendMutation('delete', explorer.deleteDialogState.path);
  }
});

window.addEventListener('resize', scheduleFitAllVisibleTerminals);

directoryTreeEl.addEventListener(
  'wheel',
  (event) => {
    if (!event.ctrlKey) {
      return;
    }
    event.preventDefault();
    setTreeFontSize(appearance.treeFontSize + (event.deltaY < 0 ? 1 : -1));
  },
  { passive: false }
);

sidebarToggleButton.addEventListener('click', () => {
  const opening = workspaceEl.classList.contains('explorer-hidden');
  setExplorerHidden(!opening);
  if (opening && narrowScreen.matches) byId('sessionsSwitch').focus();
});

explorerResizer.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) {
    return;
  }
  appearance.explorerResize = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startWidth: appearance.explorerWidth
  };
  workspaceEl.classList.add('resizing-explorer');
  explorerResizer.setPointerCapture(event.pointerId);
  event.preventDefault();
});

explorerResizer.addEventListener('pointermove', (event) => {
  if (!appearance.explorerResize || appearance.explorerResize.pointerId !== event.pointerId) {
    return;
  }
  setExplorerWidth(
    appearance.explorerResize.startWidth + event.clientX - appearance.explorerResize.startX,
    false
  );
});

const finishExplorerResize = (event: PointerEvent) => {
  if (!appearance.explorerResize || appearance.explorerResize.pointerId !== event.pointerId) {
    return;
  }
  appearance.explorerResize = null;
  workspaceEl.classList.remove('resizing-explorer');
  setExplorerWidth(appearance.explorerWidth, true);
};

explorerResizer.addEventListener('pointerup', finishExplorerResize);

explorerResizer.addEventListener('pointercancel', finishExplorerResize);

explorerResizer.addEventListener('dblclick', () => setExplorerWidth(248));

explorerResizer.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
    return;
  }
  event.preventDefault();
  setExplorerWidth(appearance.explorerWidth + (event.key === 'ArrowLeft' ? -20 : 20));
});

window.addEventListener('resize', () => setExplorerWidth(appearance.explorerWidth, false));

async function init() {
  applyPreferences(appearance.preferences);
  setExplorerWidth(appearance.explorerWidth, false);
  setupChrome();
  setupSidebar(openFromSidebar, setExplorerWidth);
  setupExplorer();
  setupTerminalKeys();
  setupSessionViews();
  const rootGroup = createGroup();
  focusGroup(rootGroup);
  try {
    const response = await fetch('/api/config', { cache: 'no-store' });
    if (!response.ok) {
      throw new Error('Config unavailable');
    }
    authState.config = { ...authState.config, ...(await response.json()) };
    titleEl.textContent = authState.config.title || 'WSTerm';
    if (authState.config.authRequired) {
      authState.authenticated = (await fetch('/api/session', { cache: 'no-store' })).ok;
    } else {
      authState.authenticated = true;
    }
    updateControls();
    renderDirectoryTree();
    if (authState.authenticated) {
      initializeFilesystemTree();
      setStatus('pending', '已登录，选择会话或新建终端');
    } else {
      setStatus('pending', '需要访问令牌');
      showAuthentication();
    }
  } catch {
    setStatus('offline', '服务不可用');
    updateControls();
  }
}

byId<HTMLButtonElement>('utilityClose').addEventListener('click', () => utilityDialog.close());

utilityDialog.addEventListener('close', () => {
  if (!utilityDialog.open) {
    desktop.utilityCleanup();
    desktop.utilityCleanup = () => {};
  }
});

byId<HTMLFormElement>('pathForm').addEventListener('submit', (event) => {
  event.preventDefault();
  navigateDirectory(pathInput.value);
});

const applyTreeSearch = () => {
  clearTimeout(explorer.searchTimer);
  if (byId<HTMLSelectElement>('treeSearchMode').value === 'remote') {
    explorer.treeRoot = explorer.currentCwd;
    expandedDirectories.add(explorer.treeRoot);
    loadDirectory(explorer.treeRoot, true);
  } else renderDirectoryTree();
};

treeFilter.addEventListener('input', () => {
  clearTimeout(explorer.searchTimer);
  if (byId<HTMLSelectElement>('treeSearchMode').value === 'remote')
    explorer.searchTimer = window.setTimeout(applyTreeSearch, 300);
  else renderDirectoryTree();
});

byId<HTMLSelectElement>('treeSearchMode').addEventListener('change', () => {
  treeFilter.value = '';
  loadDirectory(explorer.currentCwd, true);
  renderDirectoryTree();
});

byId<HTMLButtonElement>('hiddenButton').addEventListener('click', () => {
  explorer.showHidden = !explorer.showHidden;
  const button = byId<HTMLButtonElement>('hiddenButton');
  button.setAttribute('aria-pressed', String(explorer.showHidden));
  button.title = explorer.showHidden ? '隐藏隐藏文件' : '显示隐藏文件';
  button.setAttribute('aria-label', button.title);
  button.replaceChildren(WorkbenchIcons(explorer.showHidden ? 'visible' : 'hidden'));
  directoryCache.clear();
  for (const value of expandedDirectories) loadDirectory(value, true);
  renderDirectoryTree();
});

byId<HTMLButtonElement>('uploadButton').addEventListener('click', () => uploadInput.click());

uploadInput.addEventListener('change', () => uploadFiles([...(uploadInput.files || [])]).catch(notifyError));

filesPanel.addEventListener('dragover', (event) => {
  if (event.dataTransfer?.types.includes('Files')) {
    event.preventDefault();
    filesPanel.classList.add('file-drop-target');
  }
});

filesPanel.addEventListener('dragleave', (event) => {
  if (!filesPanel.contains(event.relatedTarget as Node | null)) filesPanel.classList.remove('file-drop-target');
});

filesPanel.addEventListener('drop', (event) => {
  filesPanel.classList.remove('file-drop-target');
  if (!event.dataTransfer?.files.length) return;
  event.preventDefault();
  if (authState.authenticated) uploadFiles([...event.dataTransfer.files]).catch(notifyError);
});

byId<HTMLButtonElement>('sessionsButton').addEventListener('click', () => showSessions().catch(notifyError));

byId<HTMLButtonElement>('auditButton').addEventListener('click', () => showAudit().catch(notifyError));

byId<HTMLButtonElement>('draftsButton').addEventListener('click', () =>
  showDrafts(openFile).catch(notifyError)
);

byId<HTMLButtonElement>('commandButton').addEventListener('click', showCommands);

byId<HTMLButtonElement>('settingsButton').addEventListener('click', () => showSettings());

matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
  if (appearance.preferences.theme === 'system') applyPreferences(appearance.preferences);
});

byId<HTMLButtonElement>('tabOverviewButton').addEventListener('click', showTabOverview);

byId<HTMLButtonElement>('saveAllButton').addEventListener('click', () => saveAllFiles().catch(notifyError));

byId<HTMLButtonElement>('copyEntriesButton').addEventListener('click', () => setFileClipboard('copy'));

byId<HTMLButtonElement>('cutEntriesButton').addEventListener('click', () => setFileClipboard('move'));

byId<HTMLButtonElement>('pasteEntriesButton').addEventListener('click', () => {
  if (explorer.fileClipboard)
    batchFiles(explorer.fileClipboard.operation, [...explorer.fileClipboard.paths]).catch(notifyError);
});

byId<HTMLButtonElement>('duplicateEntriesButton').addEventListener('click', () =>
  batchFiles('duplicate').catch(notifyError)
);

byId<HTMLButtonElement>('deleteEntriesButton').addEventListener('click', () =>
  batchFiles('delete').catch(notifyError)
);

byId<HTMLInputElement>('selectAllEntries').addEventListener('change', (event) => {
  for (const value of visibleEntryPaths()) {
    if ((event.target as HTMLInputElement).checked) selectedEntries.add(value);
    else selectedEntries.delete(value);
  }
  updateSelectionControls();
});

pathInput.addEventListener('input', () => {
  explorer.completionRequest++;
  clearTimeout(explorer.completionTimer);
  explorer.completionTimer = window.setTimeout(completePath, 180);
});

pathInput.addEventListener('keydown', (event) => {
  if (event.key === 'Tab' && !event.shiftKey) {
    const options = [...byId<HTMLDataListElement>('pathSuggestions').options];
    if (options.length === 1 && options[0].value.startsWith(pathInput.value)) {
      event.preventDefault();
      pathInput.value = options[0].value;
      completePath();
    }
  }
});

new ResizeObserver(positionFocusedGroup).observe(layoutRoot);

document
  .querySelectorAll<HTMLElement>('[data-icon]')
  .forEach((button) => button.append(WorkbenchIcons(button.dataset.icon)));

for (const button of treeContextMenu.querySelectorAll('button')) {
  const action = button.dataset.action || '';
  const name =
    {
      'create-file': 'file-add',
      'create-directory': 'folder-add',
      'copy-path': 'copy',
      bookmark: 'star',
      properties: 'info',
      size: 'info',
      'open-as': 'preview'
    }[action] || action;
  button.prepend(WorkbenchIcons(name));
}

sidebarToggleButton.replaceChildren(WorkbenchIcons('panel'));

createFileButton.replaceChildren(WorkbenchIcons('file-add'));

createDirectoryButton.replaceChildren(WorkbenchIcons('folder-add'));

refreshTreeButton.replaceChildren(WorkbenchIcons('refresh'));

window.addEventListener('beforeunload', (event) => {
  if ([...tabs.values()].some((tab) => tab.type === 'file' && tab.dirty)) {
    event.preventDefault();
    event.returnValue = '';
  }
  saveWorkspace();
});

window.addEventListener('focus', checkExternalFiles);

document.addEventListener('visibilitychange', () => {
  if (document.hidden) saveWorkspace();
  if (document.hidden && documentsState.draftsEnabled)
    for (const tab of tabs.values()) if (tab.type === 'file' && tab.dirty) flushDraft(tab).catch(() => {});
});

setInterval(checkExternalFiles, 8000);

renderBookmarks();

init();
