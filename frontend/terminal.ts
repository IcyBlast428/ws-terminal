import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import type { TerminalCommand, TerminalEvent } from '../shared/terminal';
import { utilityBody, utilityDialog } from './dom.js';
import { api, requestLogin, statusOf } from './http.js';
import { activateTab, closeTab, createGroup, makeTabChrome, updateControls } from './layout.js';
import { normalizePath } from './paths.js';
import { appearance, authState, desktop, groups, tabs } from './state.js';
import { focusedGroup, focusedTab, focusedTerminal, terminalTabs } from './tabs.js';
import { endTerminalSession, terminalUrl } from './terminal-api.js';
import { fitTerminal, setTerminalFontSize } from './terminal-display.js';
import { terminalTheme } from './theme.js';
import type { SessionInfo, TerminalTab } from './types.js';
import {
  actionButton,
  choose,
  copyText,
  inputAction,
  notifyError,
  openUtility,
  setStatus,
  utilityChoice
} from './ui.js';
import { WorkbenchModel } from './workbench-model.js';

function createTerminalInstance() {
  const fitAddon = new FitAddon();
  const term = new Terminal({
    cursorBlink: appearance.preferences.cursorBlink,
    convertEol: false,
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
    fontSize: appearance.terminalFontSize,
    letterSpacing: 0,
    lineHeight: 1.15,
    scrollback: appearance.preferences.scrollback,
    tabStopWidth: 4,
    theme: {
      background: '#101216',
      foreground: '#e7edf4',
      cursor: '#63d7aa',
      selectionBackground: '#334155',
      black: '#0f172a',
      red: '#fb7185',
      green: '#6ee7b7',
      yellow: '#facc15',
      blue: '#93c5fd',
      magenta: '#c4b5fd',
      cyan: '#67e8f9',
      white: '#e5e7eb',
      brightBlack: '#64748b',
      brightRed: '#fda4af',
      brightGreen: '#86efac',
      brightYellow: '#fde68a',
      brightBlue: '#bfdbfe',
      brightMagenta: '#ddd6fe',
      brightCyan: '#a5f3fc',
      brightWhite: '#f8fafc'
    }
  });
  term.loadAddon(fitAddon);
  term.options.theme = terminalTheme();
  return { term, fitAddon };
}

function closeTerminalView(terminal: TerminalTab) {
  closeTab(terminal.id, true, { endTerminal: false });
}

export function createTerminal(
  group = focusedGroup(),
  resume: SessionInfo | null = null,
  startCwd: string | null = null
) {
  if (!authState.authenticated || terminalTabs().length >= authState.config.maxSessions) {
    if (!authState.authenticated) {
      requestLogin();
    }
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
  pane.append(host);
  group.panes.append(pane);
  const terminal: TerminalTab = {
    id,
    groupId: group.id,
    type: 'terminal',
    title: `Terminal ${number}`,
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
  term.attachCustomKeyEventHandler((event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c' && term.hasSelection()) {
      copyText(term.getSelection());
      return false;
    }
    return true;
  });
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
    if (event.button === 0 && term.hasSelection()) {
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

export function openTerminalSocket(terminal: TerminalTab) {
  if (!terminal || terminal.closed || terminal.socket) {
    return;
  }
  fitTerminal(terminal);
  clearTimeout(terminal.reconnectTimer);
  const socket = new WebSocket(terminalUrl(terminal.term, terminal));
  terminal.socket = socket;
  if (focusedTab()?.id === terminal.id) {
    setStatus('pending', 'Terminal 连接中');
  }
  updateControls();
  socket.addEventListener('open', () => {
    if (terminal.closed) {
      try {
        socket.send(JSON.stringify({ type: 'close' } satisfies TerminalCommand));
      } catch {
        socket.close(1000, 'terminal tab closed');
      }
      return;
    }
    terminal.connected = true;
    if (focusedTab()?.id === terminal.id) {
      setStatus('ready', 'Terminal 已连接');
    }
    updateControls();
    requestAnimationFrame(() => fitTerminal(terminal));
  });
  socket.addEventListener('message', (event) => {
    if (!terminal.closed && event.target === terminal.socket) handleTerminalMessage(terminal, event);
  });
  socket.addEventListener('close', async (event) => {
    if (socket !== terminal.socket) return;
    terminal.connected = false;
    terminal.socket = null;
    terminal.processExited = terminal.processExited || event.reason === 'process exited';
    if (terminal.closed) {
      return;
    }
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
      return;
    }
    if (terminal.sessionId && authState.authenticated && !authState.loggingOut) {
      scheduleReconnect(terminal);
      return;
    }
    if (authState.config.authRequired && !authState.loggingOut) {
      try {
        authState.authenticated = (await fetch('/api/session', { cache: 'no-store' })).ok;
      } catch {
        authState.authenticated = false;
      }
    }
    if (focusedTab()?.id === terminal.id) {
      setStatus(
        authState.authenticated ? 'offline' : 'pending',
        authState.authenticated ? 'Terminal 已断开' : '需要访问令牌'
      );
    }
    updateControls();
  });
  socket.addEventListener('error', () => {
    if (focusedTab()?.id === terminal.id) {
      setStatus('offline', 'Terminal 连接错误');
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
    terminal.reconnectStartedAt = null;
    terminal.reconnectAttempts = 0;
    terminal.shell = message.shell || '';
    terminal.cwd = normalizePath(message.cwd);
    if (focusedTab()?.id === terminal.id) {
      setStatus('ready', `${terminal.shell || 'shell'} · ${terminal.cwd}`);
    }
    return;
  }
  if (message.type === 'cwd') {
    terminal.cwd = normalizePath(message.path);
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
    setStatus('offline', '终端恢复期限已过');
    return;
  }
  if (focusedTab()?.id === terminal.id) setStatus('pending', '连接中断，正在恢复终端');
  const delay = Math.min(10000, 500 * 2 ** Math.min(terminal.reconnectAttempts++, 5));
  terminal.reconnectTimer = window.setTimeout(async () => {
    try {
      const result = await api('/api/terminals');
      if (terminal.closed || terminal.socket || authState.loggingOut) return;
      const current = result.sessions.find((session) => session.id === terminal.sessionId);
      if (!current || current.attachmentVersion !== terminal.attachmentVersion) {
        closeTerminalView(terminal);
        setStatus('offline', current ? '终端已由其他页面接管' : '原终端已结束');
        return;
      }
      openTerminalSocket(terminal);
    } catch (error) {
      if (statusOf(error) === 401) {
        authState.authenticated = false;
        updateControls();
        setStatus('pending', '登录已过期');
      } else scheduleReconnect(terminal);
    }
  }, delay);
}

async function approvePaste(terminal: TerminalTab, text: string) {
  if (!text) return;
  if (terminal.closed || !terminal.connected) throw new Error('目标终端未连接，未发送粘贴内容');
  if (new TextEncoder().encode(text).length > (authState.config.maxInputBytes || 65536))
    throw new Error('粘贴内容超过终端单次输入限制');
  if (WorkbenchModel.needsPasteApproval(text)) {
    const originalSession = terminal.sessionId;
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
    if (!accepted || terminal.sessionId !== originalSession) return;
  }
  if (terminal.closed || !terminal.connected || terminal.socket?.readyState !== WebSocket.OPEN)
    throw new Error('目标终端已断开，未发送粘贴内容');
  terminal.term.paste(text);
  terminal.term.focus();
}

export async function showSessions() {
  const result = await api('/api/terminals');
  openUtility(`终端会话 · ${result.sessions.length} / ${authState.config.maxSessions}`);
  if (!result.sessions.length) utilityBody.textContent = '暂无终端会话';
  for (const session of result.sessions) {
    const row = document.createElement('div');
    row.className = 'utility-row';
    const label = document.createElement('span');
    const remaining = () =>
      session.reconnectExpiresAt
        ? Math.max(0, Math.ceil((Date.parse(session.reconnectExpiresAt) - Date.now()) / 1000))
        : 0;
    const update = () => {
      label.textContent = `PID ${session.pid} · ${session.cwd} · ${session.attached ? '已连接' : `等待重连 · 剩余 ${remaining()} 秒`} · ${new Date(session.startedAt).toLocaleTimeString()}`;
    };
    update();
    const timer = setInterval(update, 1000);
    const oldCleanup = desktop.utilityCleanup;
    desktop.utilityCleanup = () => {
      oldCleanup();
      clearInterval(timer);
    };
    row.append(
      label,
      actionButton(session.attached ? '打开 / 接管' : '恢复终端', async () => {
        const local = terminalTabs().find((tab) => tab.sessionId === session.id);
        if (local) {
          utilityDialog.close();
          activateTab(local.id);
          if (!local.socket) openTerminalSocket(local);
          return;
        }
        const fresh = await api('/api/terminals');
        const current = fresh.sessions.find((item) => item.id === session.id);
        if (!current) {
          await showSessions();
          throw new Error('原终端已结束，未创建新进程');
        }
        if (
          current.attached &&
          !(await choose(
            '接管终端',
            `PID ${session.pid} · ${session.cwd}。原页面的连接将关闭，但不会结束进程。`,
            [
              { label: '取消', value: false },
              { label: '接管', value: true }
            ]
          ))
        )
          return;
        utilityDialog.close();
        createTerminal(focusedGroup(), current);
      }),
      actionButton(
        '结束',
        async () => {
          await endTerminalSession(session.id, session.attachmentVersion);
          await showSessions();
        },
        'danger-button'
      )
    );
    utilityBody.append(row);
  }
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
  });
}
