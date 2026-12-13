import { byId, utilityBody, utilityDialog } from './dom.js';
import { WorkbenchIcons } from './icons.js';
import { activateTab, closeTab } from './layout.js';
import { narrowScreen } from './sidebar.js';
import { authState, groups } from './state.js';
import { focusedGroup, focusedTerminal, terminalTabs } from './tabs.js';
import { endTerminalSession, listTerminalSessions } from './terminal-api.js';
import type { Group, SessionInfo, TerminalTab } from './types.js';
import { choose, notifyError, openUtility } from './ui.js';

interface Actions {
  create(group: Group | null | undefined, resume?: SessionInfo): TerminalTab | null;
  reconnect(tab: TerminalTab): void;
}
let actions: Actions;
let signedIn = false;
let sessions: SessionInfo[] = [];
let stale = false;
let revision = 0;
let refreshTimer: number | undefined;
const opening = new Set<string>();
const closing = new WeakSet<TerminalTab>();
const names = new Map<string, string>();
const lastRender = new WeakMap<HTMLElement, string>();

export function inventoryAtLimit() {
  return sessions.length >= authState.config.maxSessions;
}

function localSession(id: string) {
  return terminalTabs().find((tab) => tab.sessionId === id);
}

export function sessionTitle(id: string) {
  return localSession(id)?.title || names.get(id);
}

function labelFor(session: SessionInfo) {
  return sessionTitle(session.id) || (session.attached ? '其他页面的终端' : '待恢复终端');
}

function countdown(session: SessionInfo) {
  const time = document.createElement('time');
  time.className = 'session-expiry';
  time.dateTime = session.reconnectExpiresAt || '';
  return time;
}

function tick() {
  for (const timer of document.querySelectorAll<HTMLTimeElement>('time.session-expiry')) {
    const seconds = Math.ceil((Date.parse(timer.dateTime) - Date.now()) / 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    timer.textContent =
      seconds > 0 ? `剩余 ${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}` : '已到恢复期限';
  }
}

function button(label: string, run: () => unknown, className = '') {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = label;
  node.className = className;
  node.addEventListener('click', () => Promise.resolve().then(run).catch(notifyError));
  return node;
}

function hostLabel() {
  const host = authState.config.node;
  return host ? `${host.user}@${host.name}` : location.hostname;
}

function detail(session: SessionInfo) {
  return `${hostLabel()} · PID ${session.pid}\n${session.cwd}`;
}

async function enter(session: SessionInfo, group: Group | null | undefined) {
  if (opening.has(session.id)) return;
  opening.add(session.id);
  try {
    const tab = localSession(session.id);
    if (tab) {
      activateTab(tab.id);
      if (!tab.socket) actions.reconnect(tab);
      return;
    }
    // The list may be old. An expired ID must never silently create a new PTY.
    const current = (await listTerminalSessions()).find((item) => item.id === session.id);
    if (!current) throw new Error('原终端已结束，未创建新进程');
    if (
      current.attached &&
      !(await choose('接管终端', detail(current) + '\n原页面的连接将关闭，进程会继续运行。', [
        { label: '取消', value: false },
        { label: '确认接管', value: true }
      ]))
    )
      return;
    if (authState.loggingOut || !authState.authenticated || localSession(current.id)) return;
    const destination = group && groups.has(group.id) ? group : focusedGroup();
    const opened = actions.create(destination, current);
    if (!opened) throw new Error('终端数量已达上限');
  } finally {
    opening.delete(session.id);
    refreshSessionViews();
  }
}

function mayEnd(session: SessionInfo) {
  const local = localSession(session.id);
  return !local || (local.hasAttached && local.attachmentVersion === session.attachmentVersion);
}

async function end(session: SessionInfo) {
  if (
    !(await choose('结束终端进程？', detail(session) + '\n此终端中运行的任务可能中断，结束后无法恢复。', [
      { label: '取消', value: false },
      { label: '确认结束', value: true, danger: true }
    ]))
  )
    return;
  // Only the server can authorize this version. Keep the tab until the
  // versioned DELETE has succeeded or a definitive WS close arrives.
  try {
    if (!mayEnd(session)) throw new Error('终端状态已变化，请重新确认');
    await endTerminalSession(session.id, session.attachmentVersion);
    const tab = localSession(session.id);
    if (tab && tab.attachmentVersion === session.attachmentVersion) closeTerminalView(tab);
  } finally {
    refreshSessionViews();
  }
}

export function closeTerminalView(tab: TerminalTab) {
  if (tab.closed) return;
  const socket = tab.socket;
  tab.socket = null;
  closeTab(tab.id, true, { endTerminal: false });
  socket?.close();
  refreshSessionViews();
}

export async function confirmTerminalClose(tab: TerminalTab) {
  if (closing.has(tab) || tab.closed || utilityDialog.open) return;
  closing.add(tab);
  try {
    const id = tab.sessionId;
    const version = tab.attachmentVersion;
    const session = sessions.find((item) => item.id === id && item.attachmentVersion === version);
    const canEnd = tab.hasAttached && id && version;
    const grace = authState.config.reconnectGraceSeconds ?? 300;
    const duration = grace % 60 ? `${grace} 秒` : `${grace / 60} 分钟`;
    const text = session ? detail(session) : `${hostLabel()} · ${tab.cwd || '连接中'}`;
    const choice = await choose(
      `离开 ${tab.title}？`,
      text + `\n暂时断开后，进程最多保留 ${duration}。退出登录或服务重启会提前结束进程。`,
      [
        { label: '取消', value: false },
        { label: '暂时断开', value: 'detach' },
        ...(canEnd ? [{ label: '结束进程', value: 'end', danger: true }] : [])
      ]
    );
    if (tab.closed) return;
    if (choice === 'detach') {
      if (tab.sessionId) names.set(tab.sessionId, tab.title);
      closeTerminalView(tab);
    } else if (choice === 'end' && id && version) {
      const original = session ?? (await listTerminalSessions()).find((item) => item.id === id);
      if (!original || original.attachmentVersion !== version || tab.attachmentVersion !== version)
        throw new Error('终端状态已变化，请重新确认');
      if (!tab.closed) await end(original);
    }
  } catch (error) {
    notifyError(error);
  } finally {
    closing.delete(tab);
  }
}

export async function showSessions() {
  openUtility('终端会话');
  const list = document.createElement('div');
  list.className = 'session-manager';
  list.textContent = '正在查询会话…';
  utilityBody.append(list);
  const result = await listTerminalSessions().catch(() => null);
  if (!utilityDialog.open || !list.isConnected) return;
  if (!result) {
    list.textContent = '无法获取会话列表。';
    list.append(button('重试', showSessions));
    return;
  }
  byId('utilityTitle').textContent = `终端会话 · ${result.length} / ${authState.config.maxSessions}`;
  list.textContent = result.length ? '' : '暂无终端会话';
  for (const session of result) {
    const row = document.createElement('div');
    row.className = 'utility-row';
    const label = document.createElement('span');
    const local = localSession(session.id);
    label.textContent = `${labelFor(session)} · PID ${session.pid} · ${session.cwd} · ${new Date(session.startedAt).toLocaleTimeString()} · `;
    label.append(session.attached ? (local ? '本页' : '其他页面') : countdown(session));
    row.append(
      label,
      button(local ? '定位' : session.attached ? '接管' : '恢复终端', () => {
        utilityDialog.close();
        return enter(session, focusedGroup());
      })
    );
    if (mayEnd(session)) row.append(button('结束', () => end(session), 'danger-button'));
    list.append(row);
  }
  tick();
}

function sessionRow(session: SessionInfo, group?: Group) {
  const row = button('', () => enter(session, group || focusedGroup()), 'session-item');
  const local = localSession(session.id);
  const label = document.createElement('span');
  label.className = 'session-title';
  label.textContent = labelFor(session);
  const action = local ? '定位' : session.attached ? '接管' : '恢复';
  const status = document.createElement('span');
  status.className = 'session-action';
  status.textContent = action;
  const meta = document.createElement('span');
  meta.className = 'session-location';
  const path = document.createElement('span');
  path.textContent = `PID ${session.pid} · ${local?.cwd || session.cwd}`;
  meta.append(path);
  if (!session.attached) {
    meta.append(countdown(session));
    row.classList.add('waiting');
  }
  row.title = detail(session);
  row.setAttribute('aria-label', `${action}终端 ${label.textContent} PID ${session.pid} ${session.cwd}`);
  row.classList.toggle('current', Boolean(local && local === focusedTerminal()));
  row.append(label, status, meta);
  return row;
}

function emptyState(group: Group, waiting: SessionInfo[]) {
  const container = document.createElement('div');
  container.className = 'session-start';
  const mark = WorkbenchIcons('terminal');
  const title = document.createElement('h2');
  title.textContent = waiting.length ? '恢复工作' : '开始工作';
  const start = button('新建终端', () => actions.create(group), waiting.length ? '' : 'primary-button');
  start.prepend(WorkbenchIcons('terminal'));
  start.setAttribute('aria-label', '在此分屏新建终端');
  container.append(mark, title);
  if (waiting.length) {
    container.append(...waiting.map((session) => sessionRow(session, group)));
  } else {
    const hint = document.createElement('div');
    hint.className = 'start-location';
    const config = authState.config;
    const path = 'cwd' in config && typeof config.cwd === 'string' ? config.cwd : '';
    hint.textContent = [hostLabel(), path].filter(Boolean).join(' · ');
    container.append(hint);
  }
  container.append(start);
  group.placeholder.replaceChildren(container);
}

function renderSessions() {
  const list = byId('sessionList');
  const waiting = sessions.filter((session) => !session.attached && !localSession(session.id));
  const count = byId('sessionCount');
  const badge = byId('sessionBadge');
  badge.hidden = !signedIn || !waiting.length;
  badge.title = `${waiting.length} 个终端可恢复`;
  count.textContent = signedIn ? `${sessions.length} / ${authState.config.maxSessions}` : '';
  const key = JSON.stringify([
    signedIn,
    stale,
    sessions,
    terminalTabs().map((t) => [t.sessionId, t.title, t.cwd])
  ]);
  // Pointerdown updates focus before a click fires. Avoid replacing a button
  // under the pointer when the focused group changes.
  const listKey = key + focusedTerminal()?.id;
  if (listKey !== lastRender.get(list)) {
    lastRender.set(list, listKey);
    list.replaceChildren(...sessions.map((session) => sessionRow(session)));
    if (stale) list.append(button('刷新会话', refreshSessionViews, 'session-retry'));
    else if (signedIn && !sessions.length) {
      const text = document.createElement('div');
      text.className = 'session-empty';
      text.textContent = '暂无终端会话';
      list.append(text);
    }
  }
  const empty = [...groups.values()].filter((group) => !group.placeholder.hidden);
  // Phones hide every split but the focused one. Desktop splits stay visible,
  // so keep their buttons in place while pointerdown changes the focus.
  const focused = focusedGroup();
  const receiver = narrowScreen.matches && focused && empty.includes(focused) ? focused : empty[0];
  for (const group of empty) {
    const items = group === receiver ? waiting : [];
    const config = authState.config;
    const startKey = key + hostLabel() + ('cwd' in config ? config.cwd : '') + items.length;
    if (lastRender.get(group.placeholder) === startKey) continue;
    lastRender.set(group.placeholder, startKey);
    if (signedIn) emptyState(group, items);
    else group.placeholder.textContent = '未登录';
  }
  tick();
}

// All split panes and the sidebar share one inventory. Debounce socket bursts
// and ignore older results, including responses from a previous login.
export function refreshSessionViews() {
  if (!signedIn || authState.loggingOut) return;
  clearTimeout(refreshTimer);
  const generation = ++revision;
  refreshTimer = window.setTimeout(async () => {
    try {
      const result = await listTerminalSessions();
      if (revision !== generation) return;
      sessions = result;
      stale = false;
      for (const id of names.keys()) if (!sessions.some((session) => session.id === id)) names.delete(id);
    } catch {
      if (revision !== generation) return;
      stale = true;
    }
    renderSessions();
  }, 90);
}

export function updateSessionViews() {
  if (!actions) return;
  if (signedIn !== authState.authenticated) {
    signedIn = authState.authenticated;
    if (signedIn) refreshSessionViews();
    else {
      revision++;
      clearTimeout(refreshTimer);
      sessions = [];
      stale = false;
      names.clear();
    }
  }
  renderSessions();
}

export function initializeSessionViews(callbacks: Actions) {
  actions = callbacks;
  narrowScreen.addEventListener('change', renderSessions);
  updateSessionViews();
  const visible = () => document.visibilityState === 'visible';
  document.addEventListener('visibilitychange', () => {
    if (visible()) refreshSessionViews();
  });
  window.addEventListener('focus', refreshSessionViews);
  window.setInterval(() => {
    if (visible() && signedIn) tick();
  }, 1000);
  window.setInterval(() => {
    if (visible()) refreshSessionViews();
  }, 12000);
}
