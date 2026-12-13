import { statusOf } from './http.js';
import type { FileQueries, DirectoryEntry } from '../shared/filesystem.js';
import { byId, cwdPathEl, pathInput, treeContextMenu, treeFilter } from './dom.js';
import { WorkbenchIcons } from './icons.js';
import { queryFile } from './filesystem-api.js';
import {
  clearSelection,
  selectEntry,
  selectingByClick,
  setupSelection,
  updateSelectionControls
} from './selection.js';
import { replaceTree, setupTreeNavigation } from './explorer-navigation.js';
import { basename, dirname, normalizePath } from './paths.js';
import {
  authState,
  directoryCache,
  expandedDirectories,
  explorer,
  pendingDirectoryPaths,
  pendingDirectoryRequests,
  selectedEntries
} from './state.js';
import { focusedGroup } from './tabs.js';
import { createTerminal } from './terminal.js';
import { type DirectoryResponse, type RequestError } from './types.js';
import { actionButton, copyText, formatBytes, iconButton } from './ui.js';
import { WorkbenchModel } from './workbench-model.js';

let openFile: (path: string) => void;

export function onFileSelected(handler: (path: string) => void) {
  openFile = handler;
}

export function editDirectoryPath() {
  byId('breadcrumbs').hidden = true;
  byId('pathForm').hidden = false;
  pathInput.value = explorer.currentCwd;
  pathInput.focus();
  pathInput.select();
}

function finishPathEditing() {
  byId('pathForm').hidden = true;
  byId('breadcrumbs').hidden = false;
  pathInput.value = explorer.currentCwd;
  pathInput.setCustomValidity('');
  clearTimeout(explorer.completionTimer);
  explorer.completionRequest++;
  byId('pathSuggestions').replaceChildren();
}

export function setupExplorer() {
  setupTreeNavigation(toggleDirectory, hideTreeContextMenu);
  setupSelection();
  const cancel = () => {
    finishPathEditing();
    byId('editPathButton').focus();
  };
  byId('cancelPathButton').addEventListener('click', cancel);
  byId('clearClipboardButton').addEventListener('click', () => {
    explorer.fileClipboard = null;
    renderDirectoryTree();
    byId('multiSelectButton').focus();
  });
  pathInput.addEventListener('input', () =>
    pathInput.setCustomValidity(pathInput.value.startsWith('/') ? '' : '请输入以 / 开头的绝对路径')
  );
  pathInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  });
  byId('treeSearchMode').addEventListener('change', () => {
    const remote = byId<HTMLSelectElement>('treeSearchMode').value === 'remote';
    treeFilter.placeholder = remote ? '搜索名称' : '筛选名称';
    treeFilter.focus();
  });
}

function toggleDirectory(path: string) {
  if (expandedDirectories.has(path)) expandedDirectories.delete(path);
  else {
    expandedDirectories.add(path);
    loadDirectory(path);
  }
  renderDirectoryTree();
}

export function clearPendingDirectoryRequests() {
  for (const [requestId, request] of pendingDirectoryRequests) {
    clearTimeout(request.timeout);
    request.controller.abort();
    pendingDirectoryRequests.delete(requestId);
    pendingDirectoryPaths.delete(request.path);
  }
}

export function loadDirectory(value: string, force = false, append = false) {
  const directoryPath = normalizePath(value);
  if (
    !authState.authenticated ||
    !directoryPath ||
    (!force && pendingDirectoryPaths.has(directoryPath)) ||
    (!force && !append && directoryCache.has(directoryPath))
  ) {
    return;
  }
  if (force)
    for (const [id, pending] of pendingDirectoryRequests) {
      if (pending.path !== directoryPath) continue;
      clearTimeout(pending.timeout);
      pending.controller.abort();
      pendingDirectoryRequests.delete(id);
      pendingDirectoryPaths.delete(directoryPath);
    }
  const previous = directoryCache.get(directoryPath);
  const remoteSearch =
    byId<HTMLSelectElement>('treeSearchMode').value === 'remote' && directoryPath === explorer.currentCwd;
  const query = remoteSearch ? treeFilter.value.trim() : '';
  const params: FileQueries['list'] = { path: directoryPath, hidden: explorer.showHidden ? '1' : '0', query };
  if (append) {
    if (
      !previous?.truncated ||
      previous.query !== query.toLowerCase() ||
      previous.nextOffset == null ||
      !previous.revision
    )
      return;
    params.offset = String(previous.nextOffset);
    params.revision = previous.revision;
  }
  if (force) directoryCache.delete(directoryPath);
  const requestId = `dir-${++explorer.directoryRequestCounter}`;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => {
    controller.abort();
    pendingDirectoryRequests.delete(requestId);
    pendingDirectoryPaths.delete(directoryPath);
    directoryCache.set(directoryPath, {
      entries: previous?.entries || [],
      error: '目录读取超时，可以刷新重试',
      truncated: false
    });
    renderDirectoryTree();
  }, 8000);
  pendingDirectoryRequests.set(requestId, { path: directoryPath, timeout, controller, append, previous });
  pendingDirectoryPaths.add(directoryPath);
  queryFile('list', params, controller.signal)
    .then((payload) => {
      receiveDirectoryListing({ ...payload, requestId });
    })
    .catch((error) => {
      if (append && statusOf(error) === 409 && pendingDirectoryRequests.has(requestId)) {
        // A page from a different revision cannot be merged with the existing rows.
        loadDirectory(directoryPath, true);
        return;
      }
      receiveDirectoryError({ requestId, error: WorkbenchModel.errorText(error) });
    });
}

function receiveDirectoryListing(message: DirectoryResponse) {
  const pending = pendingDirectoryRequests.get(message.requestId);
  if (!pending) {
    return;
  }
  const directoryPath = normalizePath(message.path);
  if (!directoryPath || directoryPath !== pending.path || !Array.isArray(message.entries)) {
    receiveDirectoryError({ requestId: message.requestId, error: '未能确认目录读取结果，请刷新重试' });
    return;
  }
  clearTimeout(pending.timeout);
  pendingDirectoryRequests.delete(message.requestId);
  pendingDirectoryPaths.delete(pending.path);
  const entries = message.entries.filter(
    (entry) =>
      entry &&
      typeof entry.name === 'string' &&
      (explorer.showHidden || !entry.name.startsWith('.')) &&
      typeof entry.path === 'string' &&
      ['directory', 'file', 'symlink', 'other'].includes(entry.type)
  );
  const page =
    pending.append && pending.previous
      ? [...new Map([...pending.previous.entries, ...entries].map((entry) => [entry.path, entry])).values()]
      : entries;
  directoryCache.set(directoryPath, {
    entries: page,
    error: '',
    truncated: Boolean(message.truncated),
    nextOffset: message.nextOffset,
    total: message.total,
    query: message.query || '',
    revision: message.revision
  });
  renderDirectoryTree();
}

function receiveDirectoryError(message: RequestError) {
  const pending = pendingDirectoryRequests.get(message.requestId);
  if (!pending) {
    return false;
  }
  clearTimeout(pending.timeout);
  pendingDirectoryRequests.delete(message.requestId);
  pendingDirectoryPaths.delete(pending.path);
  directoryCache.set(pending.path, {
    entries: pending.previous?.entries || [],
    error: typeof message.error === 'string' ? message.error : '无法读取目录',
    truncated: false
  });
  renderDirectoryTree();
  return true;
}

function fileIconKind(entry: DirectoryEntry) {
  if (entry.type !== 'file') {
    return entry.type;
  }
  const extension = entry.name.toLowerCase().split('.').pop() ?? '';
  if (
    [
      'js',
      'mjs',
      'cjs',
      'ts',
      'tsx',
      'jsx',
      'py',
      'go',
      'rs',
      'java',
      'c',
      'cc',
      'cpp',
      'h',
      'hpp',
      'sh',
      'bash',
      'zsh',
      'ps1'
    ].includes(extension)
  ) {
    return 'code';
  }
  if (['json', 'yaml', 'yml', 'toml', 'ini', 'conf', 'config', 'xml', 'service', 'env'].includes(extension)) {
    return 'config';
  }
  if (['md', 'txt', 'log', 'rst'].includes(extension)) {
    return 'text';
  }
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico'].includes(extension)) {
    return 'image';
  }
  if (['zip', 'tar', 'tgz', 'gz', 'bz2', 'xz', '7z'].includes(extension)) {
    return 'archive';
  }
  return 'file';
}

function makeTreeNode(entry: DirectoryEntry, depth: number) {
  const item = document.createElement('li');
  const row = document.createElement('div');
  const isDirectory = entry.type === 'directory';
  const isExpanded = isDirectory && expandedDirectories.has(entry.path);
  row.className = `tree-row ${entry.type}${isExpanded ? ' expanded' : ''}${entry.path === explorer.currentCwd ? ' current' : ''}`;
  row.style.setProperty('--tree-depth', String(depth));
  row.dataset.path = entry.path;
  row.classList.toggle('selected', selectedEntries.has(entry.path));
  row.classList.toggle(
    'cut-entry',
    explorer.fileClipboard?.operation === 'move' && explorer.fileClipboard.paths.includes(entry.path)
  );
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.className = 'tree-select';
  checkbox.tabIndex = -1;
  checkbox.setAttribute('aria-label', `选择 ${entry.name}`);
  checkbox.addEventListener('click', (event) => {
    event.stopPropagation();
    selectEntry(entry.path, event, true);
  });
  const main = document.createElement('button');
  main.type = 'button';
  main.className = 'tree-main';
  main.title = entry.path;
  main.setAttribute('role', 'treeitem');
  main.setAttribute('aria-level', String(depth + 1));
  main.setAttribute('aria-keyshortcuts', 'Shift+F10');
  main.tabIndex = -1;
  if (isDirectory) {
    main.setAttribute('aria-expanded', String(isExpanded));
  }
  const chevron = document.createElement('span');
  chevron.className = 'tree-chevron';
  chevron.setAttribute('aria-hidden', 'true');
  if (isDirectory) chevron.append(WorkbenchIcons(isExpanded ? 'down' : 'right'));
  chevron.title = isDirectory ? (isExpanded ? '折叠目录' : '展开目录') : '';
  const icon = document.createElement('span');
  const iconKind = fileIconKind(entry);
  icon.className = `tree-icon ${iconKind}`;
  icon.append(WorkbenchIcons(iconKind));
  icon.setAttribute('aria-hidden', 'true');
  const name = document.createElement('span');
  name.className = 'tree-name';
  name.textContent = depth === 0 ? basename(entry.name) : entry.name;
  main.setAttribute('aria-label', entry.name);
  main.append(chevron, icon, name);
  const size = document.createElement('span');
  size.className = 'tree-size';
  size.textContent =
    entry.type === 'directory'
      ? ''
      : entry.type === 'file'
        ? Number.isFinite(entry.size)
          ? formatBytes(entry.size)
          : '—'
        : entry.type === 'symlink'
          ? '链接'
          : '特殊';
  size.title = entry.type === 'directory' ? '为避免递归扫描，不计算目录总大小' : size.textContent;
  const action = document.createElement('button');
  action.type = 'button';
  action.className = 'tree-action';
  action.tabIndex = -1;
  action.setAttribute('aria-haspopup', 'menu');
  action.append(WorkbenchIcons('more'));
  action.title = `${entry.name} 操作`;
  action.setAttribute('aria-label', `${entry.name} 操作`);
  row.append(checkbox, main, size, action);
  item.append(row);
  main.addEventListener('click', (event) => {
    // Expanding from the chevron leaves the working directory and selection
    // unchanged, including entries hidden by folding a selected branch.
    if (isDirectory && (event.target as Element).closest('.tree-chevron')) {
      toggleDirectory(entry.path);
      return;
    }
    if (selectingByClick(event) && entry.path !== explorer.treeRoot) {
      selectEntry(entry.path, event, true);
      return;
    }
    clearSelection();
    explorer.selectionAnchor = entry.path;
    if (!isDirectory) {
      openFile(entry.path);
      return;
    }
    explorer.currentCwd = entry.path;
    finishPathEditing();
    cwdPathEl.textContent = entry.path;
    cwdPathEl.title = entry.path;
    toggleDirectory(entry.path);
  });
  action.addEventListener('click', (event) => {
    event.stopPropagation();
    const bounds = action.getBoundingClientRect();
    showTreeContextMenu(entry, bounds.right, bounds.bottom);
  });
  row.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    showTreeContextMenu(entry, event.clientX, event.clientY);
  });
  if (isExpanded) {
    const listing = directoryCache.get(entry.path);
    if (!listing) {
      const loading = document.createElement('div');
      loading.className = 'tree-message';
      loading.textContent = '读取中';
      item.append(loading);
    } else if (listing.error) {
      const error = document.createElement('div');
      error.className = 'tree-message';
      error.textContent = listing.error;
      item.append(error);
    } else {
      const children = document.createElement('ul');
      children.className = 'tree-list';
      children.setAttribute('role', 'group');
      const filter =
        byId<HTMLSelectElement>('treeSearchMode').value === 'local'
          ? treeFilter.value.trim().toLowerCase()
          : '';
      for (const child of listing.entries.filter(
        (child) => !filter || child.name.toLowerCase().includes(filter) || expandedDirectories.has(child.path)
      )) {
        children.append(makeTreeNode(child, depth + 1));
      }
      if (!children.childElementCount && !listing.truncated && depth === 0) {
        const empty = document.createElement('li');
        empty.className = 'tree-empty';
        empty.textContent = filter || listing.query ? '没有匹配的条目' : '此目录没有可见条目';
        children.append(empty);
      }
      if (listing.truncated) {
        const limit = document.createElement('li');
        limit.className = 'tree-limit';
        const more = actionButton(`加载更多（${listing.entries.length} / ${listing.total}）`, () =>
          loadDirectory(entry.path, false, true)
        );
        more.tabIndex = -1;
        limit.append(more);
        children.append(limit);
      }
      item.append(children);
    }
  }
  return item;
}

export function renderDirectoryTree() {
  const tree = document.createElement('ul');
  tree.className = 'tree-list';
  tree.setAttribute('role', 'tree');
  tree.setAttribute('aria-label', '服务器文件');
  tree.setAttribute('aria-multiselectable', 'true');
  tree.append(makeTreeNode({ name: explorer.treeRoot, path: explorer.treeRoot, type: 'directory' }, 0));
  replaceTree(tree);
  const listing = directoryCache.get(explorer.currentCwd);
  byId('treeSummary').textContent =
    listing && !listing.error
      ? `已加载 ${listing.entries.length} / ${listing.total ?? listing.entries.length}${listing.query ? ' · 名称搜索结果' : ''}`
      : '';
  renderBreadcrumbs();
  updateSelectionControls();
}

function showTreeContextMenu(entry: DirectoryEntry, x: number, y: number) {
  explorer.contextEntry = entry;
  for (const button of treeContextMenu.querySelectorAll('button')) {
    const action = button.dataset.action || '';
    button.hidden =
      (action.startsWith('create-') && entry.type !== 'directory') ||
      ((action === 'rename' || action === 'delete') && entry.path === '/') ||
      (action === 'download' && entry.type === 'directory') ||
      (action === 'history' && entry.type !== 'file') ||
      ((action === 'bookmark' || action === 'size') && entry.type !== 'directory');
    if (action === 'bookmark')
      button.lastChild!.textContent = explorer.bookmarkPaths.includes(entry.path) ? '取消收藏' : '收藏目录';
    if (action === 'open-as') button.hidden = entry.type === 'directory';
    if (['copy', 'cut', 'duplicate'].includes(action) && entry.path === '/') button.hidden = true;
    if (action === 'paste') {
      button.hidden = entry.type !== 'directory';
      button.disabled = !explorer.fileClipboard || explorer.batchBusy;
    }
  }
  treeContextMenu.hidden = false;
  treeContextMenu.scrollTop = 0;
  const width = treeContextMenu.offsetWidth;
  const height = treeContextMenu.offsetHeight;
  treeContextMenu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - width - 4))}px`;
  treeContextMenu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - height - 4))}px`;
  treeContextMenu
    .querySelector<HTMLButtonElement>('button:not([hidden]):not(:disabled)')
    ?.focus({ preventScroll: true });
}

export function hideTreeContextMenu() {
  treeContextMenu.hidden = true;
  explorer.contextEntry = null;
}

export function navigateDirectory(value: string) {
  const target = normalizePath(value);
  if (!target || !authState.authenticated) return;
  clearSelection();
  explorer.treeRoot = target;
  explorer.currentCwd = target;
  finishPathEditing();
  cwdPathEl.textContent = target;
  cwdPathEl.title = target;
  treeFilter.value = '';
  expandedDirectories.add(target);
  loadDirectory(target, true);
  renderDirectoryTree();
}

export function renderBookmarks() {
  const container = byId('bookmarks');
  container.replaceChildren();
  for (const value of explorer.bookmarkPaths) {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = value;
    const label = document.createElement('span');
    label.textContent = basename(value);
    button.append(WorkbenchIcons('star'), label);
    button.addEventListener('click', () => navigateDirectory(value));
    container.append(button);
  }
}

export function toggleBookmark(value: string) {
  explorer.bookmarkPaths = explorer.bookmarkPaths.includes(value)
    ? explorer.bookmarkPaths.filter((item) => item !== value)
    : [...explorer.bookmarkPaths, value].slice(-20);
  try {
    localStorage.setItem('ws-terminal-bookmarks', JSON.stringify(explorer.bookmarkPaths));
  } catch {}
  renderBookmarks();
}

export function invalidateDirectory(pathValue: string) {
  const path = normalizePath(pathValue);
  if (!path) {
    return;
  }
  directoryCache.delete(path);
  if (expandedDirectories.has(path)) {
    loadDirectory(path, true);
  }
}

function renderBreadcrumbs() {
  const container = byId('breadcrumbs');
  container.replaceChildren();
  const up = iconButton('up', '上一级目录', () => navigateDirectory(dirname(explorer.currentCwd)));
  up.disabled = !authState.authenticated || explorer.currentCwd === '/';
  container.append(up);
  const parts = document.createElement('div');
  parts.className = 'breadcrumb-parts';
  container.append(parts);
  for (const item of WorkbenchModel.breadcrumbs(explorer.currentCwd)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = item.name;
    button.title = item.path;
    button.setAttribute('aria-label', `打开目录 ${item.path}`);
    button.disabled = !authState.authenticated;
    if (item.path === explorer.currentCwd) {
      button.setAttribute('aria-current', 'location');
      button.setAttribute('aria-label', `编辑目录路径 ${item.path}`);
      button.addEventListener('click', editDirectoryPath);
    } else button.addEventListener('click', () => navigateDirectory(item.path));
    parts.append(button);
  }
  const edit = iconButton('rename', '编辑目录路径', editDirectoryPath);
  edit.id = 'editPathButton';
  container.append(
    edit,
    iconButton('copy', '复制当前目录路径', () => copyText(explorer.currentCwd)),
    iconButton('terminal', '在当前目录新建终端', () =>
      createTerminal(focusedGroup(), null, explorer.currentCwd)
    )
  );
  parts.scrollLeft = parts.scrollWidth;
}

export async function completePath() {
  const request = ++explorer.completionRequest;
  const value = pathInput.value;
  if (!authState.authenticated || !value.startsWith('/')) return;
  const parent = value.endsWith('/') ? normalizePath(value) : dirname(value);
  const prefix = value.endsWith('/') ? '' : basename(value).toLowerCase();
  try {
    const result = await queryFile('list', {
      path: parent,
      hidden: explorer.showHidden ? '1' : '0',
      query: prefix
    });
    if (request !== explorer.completionRequest || pathInput.value !== value) return;
    const candidates = result.entries.filter(
      (entry) => entry.type === 'directory' && entry.name.toLowerCase().startsWith(prefix)
    );
    byId<HTMLDataListElement>('pathSuggestions').replaceChildren(
      ...candidates.slice(0, 50).map((entry) => {
        const option = document.createElement('option');
        option.value = entry.path + '/';
        return option;
      })
    );
  } catch {
    if (request === explorer.completionRequest) byId<HTMLDataListElement>('pathSuggestions').replaceChildren();
  }
}
