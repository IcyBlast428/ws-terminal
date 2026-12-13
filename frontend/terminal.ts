import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import type { TerminalCommand, TerminalEvent } from '../shared/terminal';
import { utilityBody } from './dom.js';
import { requestLogin, statusOf } from './http.js';
import { activateTab, createGroup, makeTabChrome, updateControls } from './layout.js';
import { normalizePath } from './paths.js';
import { appearance, authState, desktop, groups, tabs } from './state.js';
import { focusedGroup, focusedTab, focusedTerminal, occupiedTerminalCount } from './tabs.js';
import { listTerminalSessions, terminalUrl } from './terminal-api.js';
import { setupTerminalScrollback } from './terminal-search.js';
import { clearModifier, consumeModifier } from './terminal-keys.js';
import {
  closeTerminalView,
  initializeSessionViews,
  inventoryAtLimit,
  refreshSessionViews,
  sessionTitle,
  updateSessionViews
} from './session-views.js';
export { confirmTerminalClose, showSessions, updateSessionViews } from './session-views.js';
import { fitTerminal, setTerminalFontSize } from './terminal-display.js';
import { terminalTheme } from './theme.js';
import type { SessionInfo, TerminalTab } from './types.js';
import { copyText, inputAction, notifyError, openUtility, setStatus, utilityChoice } from './ui.js';
import { WorkbenchModel } from './workbench-model.js';

function createTerminalInstance() {
  const fitAddon = new FitAddon();
  const term = new Terminal({
    // Highlight search matches with xterm markers and decorations.
    allowProposedApi: true,
    cursorBlink: appearance.preferences.cursorBlink,
    convertEol: false,
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
    fontSize: appearance.terminalFontSize,
    letterSpacing: 0,
    lineHeight: 1.15,
    scrollback: appearance.preferences.scrollback,
    tabStopWidth: 4,
    disableStdin: true,
    theme: terminalTheme()
  });
  term.loadAddon(fitAddon);
  return { term, fitAddon };
}

export function setupSessionViews() {
  initializeSessionViews({ create: createTerminal, reconnect: openTerminalSocket });
}

// A successful WebSocket handshake is not a PTY attachment. Suppress input
// until ready confirms the session and attachment version for this socket.
function setConnection(terminal: TerminalTab, state: 'ready' | 'pending' | 'offline', label: string) {
  terminal.connected = state === 'ready';
  terminal.term.options.disableStdin = !terminal.connected;
  terminal.tabEl.dataset.connection = state;
  const notice = terminal.pane.querySelector<HTMLElement>('.terminal-notice')!;
  notice.hidden = terminal.connected;
  notice.textContent = label;
  terminal.selectEl.title = terminal.title + ' · ' + label;
}

export function createTerminal(
  group = focusedGroup(),
  resume: SessionInfo | null = null,
  startCwd: string | null = null
) {
  if (!authState.authenticated) {
    requestLogin();
    return null;
  }
  // Resuming an existing PTY never consumes a new slot.
  if (!resume && occupiedTerminalCount() >= authState.config.maxSessions) {
    notifyError(new Error(sessionLimitMessage));
    return null;
  }
  group = group || groups.values().next().value || createGroup();
  const { term, fitAddon } = createTerminalInstance();
  const id = `tab-${++desktop.tabCounter}`;
  const number = ++desktop.terminalCounter;
  const pane = document.createElement('section');
  pane.className = 'workbench-pane terminal-pane';
  pane.setAttribute('role', 'tabpanel');
  const host = document.createElement('div');
  host.className = 'terminal-host';
  const notice = document.createElement('div');
  notice.className = 'terminal-notice';
  notice.setAttribute('role', 'status');
  pane.append(host, notice);
  group.panes.append(pane);
  const terminal: TerminalTab = {
    id,
    groupId: group.id,
    type: 'terminal',
    title: (resume && sessionTitle(resume.id)) || `Terminal ${number}`,
    pane,
    host,
    term,
    fitAddon,
    socket: null,
    connected: false,
    closed: false,
    processExited: false,
    cwd: '',
    shell: '',
    tabEl: document.createElement('div'),
    selectEl: document.createElement('button'),
    resizeObserver: new ResizeObserver(() => fitTerminal(terminal)),
    sessionId: resume?.id || null,
    attachmentVersion: resume?.attachmentVersion,
    hasAttached: false,
    startCwd,
    lastSequence: 0,
    reconnectStartedAt: null,
    reconnectAttempts: 0
  };
  tabs.set(id, terminal);
  makeTabChrome(terminal);
  term.open(host);
  setupTerminalScrollback(terminal);
  term.attachCustomKeyEventHandler((event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c' && term.hasSelection()) {
      copyText(term.getSelection());
      return false;
    }
    return true;
  });
  host.addEventListener('compositionstart', () => clearModifier(terminal), true);
  host.addEventListener(
    'paste',
    (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      approvePaste(terminal, event.clipboardData?.getData('text/plain') || '').catch(notifyError);
    },
    { capture: true }
  );
  host.addEventListener('pointerup', (event) => {
    if (event.button === 0 && !pane.querySelector('.terminal-search') && term.hasSelection()) {
      copyText(term.getSelection());
    }
  });
  host.addEventListener('contextmenu', async (event) => {
    term.focus();
    if (!window.isSecureContext || !navigator.clipboard?.readText) {
      return;
    }
    event.preventDefault();
    try {
      const text = await navigator.clipboard.readText();
      if (text && terminal.socket?.readyState === WebSocket.OPEN && terminal.connected) {
        await approvePaste(terminal, text);
      }
    } catch {
      notifyError(new Error('无法读取剪贴板，请使用键盘或浏览器原生菜单粘贴'));
    }
  });
  host.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey) {
        return;
      }
      event.preventDefault();
      setTerminalFontSize(appearance.terminalFontSize + (event.deltaY < 0 ? 1 : -1));
    },
    { passive: false }
  );
  terminal.resizeObserver.observe(host);
  term.onData((data) => {
    if (terminal.socket && terminal.connected && terminal.socket.readyState === WebSocket.OPEN) {
      data = consumeModifier(terminal, data);
      // xterm may have added bracketed-paste escape sequences to the clipboard text.
      if (new TextEncoder().encode(data).length > (authState.config.maxInputBytes || 65536)) {
        notifyError(new Error('输入超过终端单次限制，未发送，请分段粘贴'));
        return;
      }
      terminal.socket.send(JSON.stringify({ type: 'input', data } satisfies TerminalCommand));
    }
  });
  activateTab(terminal.id);
  openTerminalSocket(terminal);
  return terminal;
}

const sessionLimitMessage = '终端数量已达上限，请恢复已有会话或结束闲置进程后再新建';
const checkingCapacity = new WeakSet<TerminalTab>();

async function rejectIfFull(terminal: TerminalTab) {
  const current = await listTerminalSessions().catch(() => null);
  if (terminal.closed || terminal.socket) return true;
  if (authState.loggingOut || !authState.authenticated) {
    setConnection(terminal, 'offline', '尚未连接');
    updateControls();
    return true;
  }
  if (!current || current.length < authState.config.maxSessions) return false;
  closeTerminalView(terminal);
  notifyError(new Error(sessionLimitMessage));
  return true;
}

export async function openTerminalSocket(terminal: TerminalTab) {
  if (!terminal || terminal.closed || terminal.socket || checkingCapacity.has(terminal)) return;
  // A detached PTY still counts. Recheck before rejecting: another page may
  // have released the slot since the sidebar was last refreshed.
  if (!terminal.sessionId && inventoryAtLimit()) {
    checkingCapacity.add(terminal);
    setConnection(terminal, 'pending', '正在核对终端数量 · 只读');
    updateControls();
    try {
      if (await rejectIfFull(terminal)) return;
    } finally {
      checkingCapacity.delete(terminal);
    }
  }
  fitTerminal(terminal);
  clearTimeout(terminal.reconnectTimer);
  const socket = new WebSocket(terminalUrl(terminal.term, terminal));
  terminal.socket = socket;
  const label = terminal.sessionId ? '正在恢复终端 · 只读' : '正在连接 · 只读';
  setConnection(terminal, 'pending', label);
  if (focusedTab()?.id === terminal.id) setStatus('pending', label);
  updateControls();
  socket.addEventListener('open', () => {
    // A pending takeover has no authority to send an explicit close.
    if (terminal.closed || terminal.socket !== socket) socket.close();
  });
  socket.addEventListener('message', (event) => {
    if (!terminal.closed && event.target === terminal.socket) handleTerminalMessage(terminal, event);
  });
  socket.addEventListener('close', async (event) => {
    if (socket !== terminal.socket) return;
    terminal.socket = null;
    if (terminal.closed) return;
    setConnection(terminal, 'offline', '连接中断 · 只读');
    terminal.processExited = terminal.processExited || event.reason === 'process exited';
    if (terminal.processExited) {
      closeTerminalView(terminal);
      return;
    }
    if (
      event.reason === 'closed by session manager' ||
      event.reason === 'terminal session expired' ||
      event.reason === 'session attached elsewhere' ||
      event.reason === 'idle timeout' ||
      event.reason === 'maximum duration'
    ) {
      closeTerminalView(terminal);
      if (event.reason === 'session attached elsewhere')
        notifyError(new Error(`${terminal.title} 已由其他页面接管，进程仍在运行`));
      return;
    }
    if (terminal.sessionId && authState.authenticated && !authState.loggingOut) {
      scheduleReconnect(terminal);
      return;
    }
    if (authState.config.authRequired && !authState.loggingOut) {
      try {
        const response = await fetch('/api/session', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
        if (response.status === 401 && !terminal.closed && !terminal.socket && !authState.loggingOut)
          requestLogin();
      } catch {
        // Connectivity loss alone does not revoke authentication or clear the directory history.
      }
    }
    if (terminal.closed || terminal.socket) return;
    // A concurrent creation may have filled the last slot after the list request.
    if (!terminal.sessionId && authState.authenticated && (await rejectIfFull(terminal))) return;
    const label = authState.authenticated ? '连接失败，请重试' : '需要重新登录';
    setConnection(terminal, 'offline', label);
    if (focusedTab()?.id === terminal.id) setStatus(authState.authenticated ? 'offline' : 'pending', label);
    updateControls();
  });
  socket.addEventListener('error', () => {
    if (!terminal.closed && terminal.socket === socket && focusedTab()?.id === terminal.id) {
      setStatus('offline', '终端连接错误');
    }
  });
}

function handleTerminalMessage(terminal: TerminalTab, event: MessageEvent<string>) {
  let message: TerminalEvent;
  try {
    message = JSON.parse(event.data);
  } catch {
    return;
  }
  if (message.type === 'output') {
    if (!Number.isSafeInteger(message.sequence) || message.sequence <= terminal.lastSequence) return;
    // The same xterm write queue survives a reconnect. Only ACK on the originating socket.
    const socket = terminal.socket;
    terminal.lastSequence = message.sequence;
    terminal.term.write(message.data || '', () => {
      if (socket && terminal.socket === socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'ack', sequence: message.sequence } satisfies TerminalCommand));
      }
    });
    return;
  }
  if (message.type === 'system') {
    terminal.term.write(message.data || '');
    return;
  }
  if (message.type === 'ready') {
    terminal.sessionId = message.id;
    terminal.attachmentVersion = message.attachmentVersion;
    terminal.hasAttached = true;
    setConnection(terminal, 'ready', '已连接');
    requestAnimationFrame(() => fitTerminal(terminal));
    terminal.reconnectStartedAt = null;
    terminal.reconnectAttempts = 0;
    terminal.shell = message.shell || '';
    terminal.cwd = normalizePath(message.cwd);
    updateControls();
    refreshSessionViews();
    if (focusedTab()?.id === terminal.id) {
      setStatus('ready', `${terminal.shell || 'shell'} · ${terminal.cwd}`);
    }
    return;
  }
  if (message.type === 'cwd' && terminal.connected) {
    terminal.cwd = normalizePath(message.path);
    updateSessionViews();
    if (focusedTab()?.id === terminal.id) {
      setStatus('ready', `${terminal.shell || 'shell'} · ${terminal.cwd}`);
    }
    return;
  }
  if (message.type === 'exit') {
    terminal.processExited = true;
    queueMicrotask(() => closeTerminalView(terminal));
  }
}

function scheduleReconnect(terminal: TerminalTab) {
  if (terminal.closed || authState.loggingOut || !authState.authenticated) return;
  terminal.reconnectStartedAt ||= Date.now();
  if (Date.now() - terminal.reconnectStartedAt > (authState.config.reconnectGraceSeconds || 300) * 1000) {
    closeTerminalView(terminal);
    notifyError(new Error(`${terminal.title} 恢复期限已过`));
    return;
  }
  setConnection(terminal, 'pending', '连接中断，正在重连 · 只读');
  updateControls();
  if (focusedTab()?.id === terminal.id) setStatus('pending', '连接中断，正在恢复终端');
  const delay = Math.min(10000, 500 * 2 ** Math.min(terminal.reconnectAttempts++, 5));
  terminal.reconnectTimer = window.setTimeout(async () => {
    try {
      const result = await listTerminalSessions();
      if (terminal.closed || terminal.socket || authState.loggingOut) return;
      const current = result.find((session) => session.id === terminal.sessionId);
      if (!current || current.attachmentVersion !== terminal.attachmentVersion) {
        closeTerminalView(terminal);
        notifyError(new Error(terminal.title + (current ? ' 已由其他页面接管' : ' 已结束')));
        return;
      }
      openTerminalSocket(terminal);
    } catch (error) {
      if (terminal.closed || terminal.socket || authState.loggingOut) return;
      // The HTTP client already handled a 401 through requestLogin.
      if (statusOf(error) !== 401) scheduleReconnect(terminal);
    }
  }, delay);
}

async function approvePaste(terminal: TerminalTab, text: string) {
  clearModifier(terminal);
  if (!text) return;
  if (terminal.closed || !terminal.connected) throw new Error('目标终端未连接，未发送粘贴内容');
  if (new TextEncoder().encode(text).length > (authState.config.maxInputBytes || 65536))
    throw new Error('粘贴内容超过终端单次输入限制');
  if (WorkbenchModel.needsPasteApproval(text)) {
    const originalSocket = terminal.socket;
    openUtility('确认粘贴到终端');
    const target = document.createElement('p');
    target.textContent = `${authState.config.node?.name || location.hostname} · ${authState.config.node?.user || ''} · ${terminal.cwd} · ${terminal.title}`;
    const preview = document.createElement('pre');
    preview.className = 'paste-preview';
    preview.textContent = WorkbenchModel.pastePreview(text);
    const count = document.createElement('p');
    count.textContent = `${text.replace(/\r\n/g, '\n').split(/[\r\n]/).length} 行 · ${new TextEncoder().encode(text).length} 字节`;
    utilityBody.append(target, count, preview);
    const accepted = await utilityChoice([
      { label: '取消', value: false },
      { label: '确认粘贴', value: true }
    ]);
    if (!accepted) return;
    if (terminal.socket !== originalSocket) throw new Error('连接已变化，请重新确认粘贴内容');
  }
  if (terminal.closed || !terminal.connected || terminal.socket?.readyState !== WebSocket.OPEN)
    throw new Error('目标终端已断开，未发送粘贴内容');
  terminal.term.paste(text);
  terminal.term.focus();
}

export function renameTerminal(tab = focusedTerminal()) {
  if (!tab || tab.type !== 'terminal') return;
  inputAction('重命名终端', '终端名称', tab.title, async (value) => {
    value = value.trim();
    if (!value || value.length > 80 || /[\x00-\x1f\x7f]/.test(value))
      throw new Error('名称需为 1 至 80 个可见字符');
    if (!tabs.has(tab.id)) throw new Error('终端已关闭');
    tab.title = value;
    tab.selectEl.textContent = value;
    tab.selectEl.title = value;
    const close = tab.tabEl.querySelector<HTMLButtonElement>('.tab-close')!;
    close.title = `关闭 ${value}`;
    close.setAttribute('aria-label', close.title);
    updateSessionViews();
  });
}
