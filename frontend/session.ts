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
import { focusedGroup, focusedTerminal, terminalTabs } from './tabs.js';
import { openTerminalSocket } from './terminal.js';
import { sessionTitle } from './session-views.js';
import { listTerminalSessions } from './terminal-api.js';
import { choose, notifyError, openUtility, setStatus } from './ui.js';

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
    byId('nodeName').textContent = node.name;
    byId('nodeUser').textContent = node.user;
    byId('nodeUser').classList.toggle('is-root', node.user === 'root');
    byId('hostButton').title = label;
    updateControls();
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

let confirmingLogout = false;

async function confirmLogout() {
  const sessions = await listTerminalSessions().catch(() => null);
  const unsaved = [...tabs.values()].flatMap((tab) => (tab.type === 'file' && tab.dirty ? [tab.path] : []));
  if (!authState.authenticated) return false;
  const local = terminalTabs();
  if (!unsaved.length && sessions?.length === 0 && !local.length) return true;
  const message = [
    sessions
      ? sessions.length
        ? `此次登录的 ${sessions.length} 个终端将同时结束，包括其他页面和等待恢复的会话。`
        : local.length
          ? '本页终端中仍有连接尚未确认。退出将关闭本页并结束此次登录的全部终端。'
          : '退出后需要重新登录以继续工作。'
      : '无法核实终端数量。退出会结束此次登录的全部终端，包括其他页面和等待恢复的会话。'
  ];
  for (const session of sessions ?? []) {
    const title = sessionTitle(session.id);
    message.push([title, `PID ${session.pid}`, session.cwd].filter(Boolean).join(' · '));
  }
  if (unsaved.length) message.push(`本页有 ${unsaved.length} 个未保存的文件，退出后将放弃修改。`, ...unsaved);
  return choose('退出登录？', message.join('\n'), [
    { label: '取消', value: false },
    { label: '确认退出', value: true, danger: true }
  ]);
}

export async function logout() {
  if (authState.loggingOut || confirmingLogout) return;
  confirmingLogout = true;
  try {
    if (!(await confirmLogout())) return;
  } finally {
    confirmingLogout = false;
  }
  authState.loggingOut = true;
  const shell = document.querySelector<HTMLElement>('.shell-page')!;
  shell.inert = true;
  byId('logoutProgress').hidden = false;
  updateControls();
  try {
    const response = await fetch('/api/logout', { method: 'POST', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('退出请求未成功，请重试');
  } catch (error) {
    authState.loggingOut = false;
    shell.inert = false;
    byId('logoutProgress').hidden = true;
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
