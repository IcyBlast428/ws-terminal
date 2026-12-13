import { initializeDrafts } from './drafts.js';
import { restoreWorkspace } from './restore-workspace.js';
import { WorkbenchAuth } from './auth.js';
import { clearPendingDirectoryRequests, loadDirectory, renderDirectoryTree } from './directory.js';
import { clearPendingFsRequests } from './documents.js';
import { byId, cwdPathEl, pathInput, utilityBody } from './dom.js';
import { api } from './http.js';
import { closeTab, focusGroup, updateControls } from './layout.js';
import {
  authState,
  directoryCache,
  expandedDirectories,
  explorer,
  recentFiles,
  selectedEntries,
  tabs
} from './state.js';
import { focusedGroup, focusedTerminal } from './tabs.js';
import { openTerminalSocket } from './terminal.js';
import { notifyError, openUtility, setStatus } from './ui.js';

export function initializeFilesystemTree() {
  explorer.currentCwd = '/';
  explorer.treeRoot = '/';
  pathInput.value = '/';
  cwdPathEl.textContent = '/';
  cwdPathEl.title = '/';
  expandedDirectories.add('/');
  loadDirectory('/', true);
  renderDirectoryTree();
  updateControls();
  loadNodeIdentity()
    .then(async () => {
      await initializeDrafts().catch(notifyError);
      restoreWorkspace();
    })
    .catch(notifyError);
}

async function loadNodeIdentity() {
  const session = await api('/api/session');
  authState.config = { ...authState.config, ...session };
  const node = session.node;
  if (node) {
    const label = `${node.name} · ${node.ip || location.hostname} · ${node.user} · ${node.mode === 'host' ? '宿主机' : '容器'}`;
    const element = byId('nodeIdentity');
    element.textContent = label;
    element.title = label;
    document.title = `${node.name} | Web Terminal`;
  }
}

export async function showAudit() {
  const result = await api('/api/audit');
  openUtility('操作记录');
  const output = document.createElement('pre');
  output.className = 'audit-output';
  output.textContent = result.items
    .slice()
    .reverse()
    .map(
      (item) =>
        `${new Date(item.time).toLocaleString()}  ${item.node}  ${item.event}  ${item.remoteAddress || ''}  ${item.path || item.sessionId || ''}${item.newPath ? ' → ' + item.newPath : ''}`
    )
    .join('\n');
  utilityBody.append(output);
}

export function showAuthentication() {
  if (authState.loggingOut) return;
  const dialog = byId<HTMLDialogElement>('authDialog');
  if (!authState.reauthUI)
    authState.reauthUI = WorkbenchAuth.mount(byId('reauthMount'), async () => {
      authState.authenticated = true;
      dialog.close();
      initializeFilesystemTree();
      updateControls();
      focusGroup(focusedGroup());
    });
  if (!dialog.open) dialog.showModal();
  authState.reauthUI.focus();
}

export async function connect() {
  try {
    if (authState.config.authRequired && !authState.authenticated) {
      showAuthentication();
      return;
    }
    const terminal = focusedTerminal();
    if (terminal && !terminal.socket) {
      openTerminalSocket(terminal);
    }
  } catch (error) {
    setStatus('offline', '服务不可用');
    notifyError(error);
    updateControls();
  }
}

export async function logout() {
  const dirtyFiles = [...tabs.values()].filter((tab) => tab.type === 'file' && tab.dirty);
  if (dirtyFiles.length && !window.confirm('存在未保存的文件，确认退出吗？')) {
    return;
  }
  authState.loggingOut = true;
  updateControls();
  try {
    const response = await fetch('/api/logout', { method: 'POST' });
    if (!response.ok) throw new Error('退出请求未成功，请重试');
  } catch (error) {
    authState.loggingOut = false;
    updateControls();
    notifyError(new Error('未能确认退出，当前内容已保留，请检查网络后重试'));
    return;
  }
  explorer.fileClipboard = null;
  selectedEntries.clear();
  recentFiles.splice(0);
  authState.authenticated = false;
  for (const tabId of [...tabs.keys()]) {
    closeTab(tabId, true);
  }
  authState.loggingOut = false;
  clearPendingDirectoryRequests();
  clearPendingFsRequests();
  directoryCache.clear();
  expandedDirectories.clear();
  explorer.currentCwd = '/';
  cwdPathEl.textContent = '/';
  cwdPathEl.title = '/';
  renderDirectoryTree();
  setStatus('pending', '需要访问令牌');
  updateControls();
  location.replace('/login');
}
