import { refreshSidebar } from './sidebar.js';
import { type DirectoryEntry, type Mutation, type FileMutation, type Operation } from '../shared/filesystem.js';
import {
  hideTreeContextMenu,
  invalidateDirectory,
  navigateDirectory,
  renderDirectoryTree
} from './directory.js';
import {
  deleteDialog,
  deleteDialogError,
  deleteMessage,
  entryDialog,
  entryDialogError,
  entryDialogTitle,
  entryNameInput,
  utilityBody
} from './dom.js';
import { openFile } from './file-view.js';
import { postFile } from './filesystem-api.js';
import { closeTab } from './layout.js';
import { beginPathChange, updateOpenPaths } from './open-paths.js';
import { basename, containsPath, dirname, normalizePath } from './paths.js';
import { confirmSelectionScope, updateSelectionControls } from './selection.js';
import {
  authState,
  documentsState,
  expandedDirectories,
  explorer,
  pendingFsRequests,
  recentFiles,
  selectedEntries,
  tabs
} from './state.js';
import { type FileTab } from './types.js';
import { choose, notifyError, openUtility, setStatus } from './ui.js';
import { WorkbenchModel } from './workbench-model.js';
import { scheduleWorkspaceSave } from './workspace.js';

export function openEntryDialog(operation: Mutation, targetPath: string) {
  hideTreeContextMenu();
  const target = normalizePath(targetPath);
  if (!target || !authState.authenticated) {
    setStatus('offline', '需要先登录');
    return;
  }
  explorer.entryDialogState = { operation, path: target };
  entryDialogError.textContent = '';
  if (operation === 'create-file') {
    entryDialogTitle.textContent = '新建文件';
    entryNameInput.value = '';
  } else if (operation === 'create-directory') {
    entryDialogTitle.textContent = '新建目录';
    entryNameInput.value = '';
  } else {
    entryDialogTitle.textContent = '重命名';
    entryNameInput.value = basename(target);
  }
  entryDialog.showModal();
  requestAnimationFrame(() => {
    entryNameInput.focus();
    entryNameInput.select();
  });
}

export function openDeleteDialog(entry: DirectoryEntry) {
  hideTreeContextMenu();
  if (!entry || entry.path === '/' || !authState.authenticated) {
    return;
  }
  explorer.deleteDialogState = { path: entry.path, entryType: entry.type };
  deleteMessage.textContent = `确定删除 ${entry.path} 吗？`;
  deleteDialogError.textContent = '';
  deleteDialog.showModal();
}

export function sendMutation(operation: Mutation, path: string, name = '') {
  if (!authState.authenticated) {
    return false;
  }
  const changesPath = operation === 'rename' || operation === 'delete';
  const finish = changesPath ? beginPathChange([path]) : null;
  if (changesPath && !finish) {
    const errorEl = operation === 'delete' ? deleteDialogError : entryDialogError;
    errorEl.textContent = '相关文件正在读取、保存或移动，请稍后重试';
    return false;
  }
  const requestId = `fs-${++documentsState.fsRequestCounter}`;
  const timeout = window.setTimeout(() => mutationFailed(requestId, '文件操作超时'), 10000);
  pendingFsRequests.set(requestId, { kind: 'mutation', operation, path, name, timeout });
  postFile('mutate', { operation, path, name }, AbortSignal.timeout(10000))
    .then((payload) => {
      receiveMutation({ ...payload, requestId });
    })
    .catch((error) => mutationFailed(requestId, WorkbenchModel.errorText(error)))
    .finally(() => finish?.());
  return true;
}

function closeTabsUnderPath(path: string) {
  for (let index = recentFiles.length - 1; index >= 0; index--)
    if (recentFiles[index] === path || recentFiles[index].startsWith(`${path}/`)) recentFiles.splice(index, 1);
  refreshSidebar();
  for (const tab of [...tabs.values()]) {
    if (tab.type === 'file' && containsPath(path, tab.path)) {
      tab.deleted = true;
      closeTab(tab.id, true);
    }
  }
}

function mutationFailed(requestId: string, error: string) {
  const pending = pendingFsRequests.get(requestId);
  if (pending?.kind !== 'mutation') return;
  clearTimeout(pending.timeout);
  pendingFsRequests.delete(requestId);
  const errorEl = pending.operation === 'delete' ? deleteDialogError : entryDialogError;
  errorEl.textContent = error;
}

function receiveMutation(message: FileMutation & { requestId: string }) {
  const pending = pendingFsRequests.get(message.requestId);
  if (!pending || pending.kind !== 'mutation') {
    return;
  }
  const creating = pending.operation === 'create-file' || pending.operation === 'create-directory';
  if (message.operation !== (creating ? 'create' : pending.operation)) {
    mutationFailed(message.requestId, '未能确认文件操作结果，请刷新目录');
    return;
  }
  clearTimeout(pending.timeout);
  pendingFsRequests.delete(message.requestId);
  if (creating) {
    entryDialog.close();
    explorer.entryDialogState = null;
    invalidateDirectory(pending.path);
    if (pending.operation === 'create-file' && message.path) {
      openFile(message.path);
    } else if (message.path) {
      expandedDirectories.add(message.path);
    }
  } else if (message.operation === 'rename') {
    entryDialog.close();
    explorer.entryDialogState = null;
    const newPath = normalizePath(message.newPath);
    if (newPath) {
      updateOpenPaths(pending.path, newPath);
    }
    invalidateDirectory(dirname(pending.path));
  } else if (pending.operation === 'delete') {
    deleteDialog.close();
    explorer.deleteDialogState = null;
    closeTabsUnderPath(pending.path);
    invalidateDirectory(dirname(pending.path));
  }
  setStatus('ready', '文件操作完成');
}

export async function setFileClipboard(operation: 'copy' | 'move', paths = [...selectedEntries]) {
  if (!authState.authenticated || explorer.batchBusy || !paths.length) return;
  if (paths.some((path) => selectedEntries.has(path)))
    paths = await confirmSelectionScope(paths, operation === 'move' ? '剪切' : '复制');
  paths = WorkbenchModel.topLevelPaths(paths.filter((value) => value !== '/'));
  if (!paths.length) return;
  explorer.fileClipboard = { operation, paths };
  renderDirectoryTree();
}

export async function batchFiles(
  operation: Operation,
  paths = [...selectedEntries],
  destination = explorer.currentCwd
) {
  if (!authState.authenticated || explorer.batchBusy) return;
  if (operation === 'delete' || operation === 'duplicate') {
    paths = await confirmSelectionScope(paths, operation === 'delete' ? '删除' : '创建副本');
  }
  paths = WorkbenchModel.topLevelPaths(paths);
  if (!paths.length) return;
  if (paths.length > 100) {
    notifyError(new Error('每次最多操作 100 个条目'));
    return;
  }
  const affected = [...tabs.values()].filter(
    (tab): tab is FileTab => tab.type === 'file' && paths.some((value) => containsPath(value, tab.path))
  );
  if (affected.some((tab) => tab.saving || tab.loading)) {
    notifyError(new Error('相关文件仍在读取或保存，请稍后重试'));
    return;
  }
  const label = { copy: '复制', move: '移动', duplicate: '创建副本', delete: '删除' }[operation];
  const detail = `${paths.join('\n')}${operation === 'copy' || operation === 'move' ? `\n→ ${destination}` : ''}${operation === 'delete' ? '\n目录必须为空。' : '\n同名目标不会被覆盖。'}${affected.some((tab) => tab.dirty) ? '\n包含未保存的文件；复制读取磁盘内容，删除将放弃编辑。' : ''}`;
  if (
    !(await choose(`确认${label} ${paths.length} 项`, detail, [
      { label: '取消', value: false },
      { label: `确认${label}`, value: true, danger: operation === 'delete' }
    ]))
  )
    return;
  const changesPath = operation === 'move' || operation === 'delete';
  const finish = changesPath ? beginPathChange(paths) : null;
  if (changesPath && !finish) {
    notifyError(new Error('相关文件正在读取、保存或移动，请稍后重试'));
    return;
  }
  explorer.batchBusy = true;
  updateSelectionControls();
  openUtility(`${label}结果`);
  utilityBody.textContent = '正在处理…';
  const resultHost = document.createElement('div');
  utilityBody.replaceChildren(resultHost);
  try {
    const result = await postFile('batch', { operation, paths, destination });
    for (const item of result.results) {
      if (item.ok) {
        selectedEntries.delete(item.path);
        if (operation === 'move' && item.newPath) updateOpenPaths(item.path, item.newPath);
        if (operation === 'delete') closeTabsUnderPath(item.path);
        if (operation === 'move' && item.newPath && containsPath(item.path, explorer.currentCwd))
          navigateDirectory(item.newPath + explorer.currentCwd.slice(item.path.length));
        if (operation === 'delete' && containsPath(item.path, explorer.currentCwd))
          navigateDirectory(dirname(item.path));
        invalidateDirectory(dirname(item.path));
        if (item.newPath) invalidateDirectory(dirname(item.newPath));
      }
      const row = document.createElement('div');
      row.className = `operation-result ${item.ok ? 'success' : 'error'}`;
      row.textContent = `${item.ok ? '完成' : '失败'} · ${item.path}${item.ok && item.newPath ? ` → ${item.newPath}` : ''}${!item.ok && item.error ? ` · ${item.error}` : ''}`;
      resultHost.append(row);
    }
    if (operation === 'move' && explorer.fileClipboard?.operation === 'move') {
      explorer.fileClipboard.paths = explorer.fileClipboard.paths.filter(
        (value) => !result.results.some((item) => item.ok && item.path === value)
      );
      if (!explorer.fileClipboard.paths.length) explorer.fileClipboard = null;
    }
    scheduleWorkspaceSave();
  } catch (error) {
    const row = document.createElement('p');
    row.className = 'error';
    row.textContent = WorkbenchModel.errorText(error);
    resultHost.append(row);
  } finally {
    finish?.();
    explorer.batchBusy = false;
    renderDirectoryTree();
  }
}
