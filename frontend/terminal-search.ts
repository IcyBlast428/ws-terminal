import type { Match } from './terminal-matches.js';
import type { IDisposable } from '@xterm/xterm';
import { WorkbenchIcons } from './icons.js';
import { clearModifier, refreshKeys } from './terminal-keys.js';
import { effectiveTheme } from './theme.js';
import type { TerminalTab } from './types.js';
import { iconButton, notifyError } from './ui.js';

export function setupTerminalScrollback({ pane, term }: TerminalTab) {
  const bottom = document.createElement('button');
  bottom.type = 'button';
  bottom.className = 'terminal-bottom';
  bottom.hidden = true;
  const unread = document.createElement('span');
  unread.textContent = '有新输出';
  unread.hidden = true;
  bottom.append(WorkbenchIcons('arrow-down'), unread, '回到底部');
  pane.append(bottom);
  bottom.addEventListener('pointerdown', (event) => event.preventDefault());
  bottom.addEventListener('click', () => {
    term.scrollToBottom();
    if (document.activeElement === bottom) term.focus();
  });

  // xterm suppresses onScroll for native viewport scrolling. Its next render
  // covers these changes, search jumps, alternate buffers and resizes.
  term.onRender(() => {
    const { viewportY, baseY } = term.buffer.active;
    const atBottom = viewportY >= baseY;
    if (bottom.hidden !== atBottom) bottom.hidden = atBottom;
    if (atBottom && !unread.hidden) unread.hidden = true;
  });
  term.onWriteParsed(() => {
    if (!bottom.hidden && unread.hidden) unread.hidden = false;
  });
}

export function showTerminalSearch(tab: TerminalTab) {
  if (tab.closed) return;
  clearModifier(tab);
  const { pane, host, term } = tab;
  const current = pane.querySelector<HTMLInputElement>('.terminal-search input');
  if (current) {
    current.focus();
    current.select();
    return;
  }

  // Keep all controls outside the xterm host and its copy/paste handlers.
  const bar = document.createElement('div');
  bar.className = 'terminal-search';
  bar.setAttribute('role', 'search');
  bar.setAttribute('aria-label', '查找终端输出');
  const input = document.createElement('input');
  input.placeholder = '查找终端输出';
  input.setAttribute('aria-label', input.placeholder);
  input.enterKeyHint = 'search';
  input.maxLength = 1024;
  input.autocomplete = 'off';
  input.autocapitalize = 'off';
  input.spellcheck = false;
  const count = document.createElement('span');
  count.setAttribute('role', 'status');
  const matchCase = document.createElement('button');
  matchCase.type = 'button';
  matchCase.textContent = 'Aa';
  matchCase.title = '区分大小写';
  matchCase.setAttribute('aria-label', matchCase.title);
  matchCase.setAttribute('aria-pressed', 'false');
  const previous = iconButton('up', '上一个匹配项 (Shift+Enter)', () => find(-1));
  const next = iconButton('arrow-down', '下一个匹配项 (Enter)', () => find(1));
  const close = iconButton('close', '关闭查找 (Esc)', () => dismiss(true));
  bar.append(input, count, matchCase, previous, next, close);
  pane.append(bar);
  refreshKeys();

  let engine: typeof import('./terminal-matches.js') | undefined;
  let timer: number | undefined;
  let refreshTimer: number | undefined;
  let lastQuery = '';
  let stale = false;
  let hits: Match[] = [];
  let index = -1;
  let more = false;
  const marks: IDisposable[] = [];
  let active: IDisposable | undefined;

  function reset() {
    active?.dispose();
    active = undefined;
    for (const mark of marks) mark.dispose();
    marks.length = 0;
    if (hits.length) term.clearSelection();
    hits = [];
    index = -1;
    lastQuery = '';
    bar.classList.remove('near-start');
    count.textContent = '';
    count.classList.remove('empty');
    previous.disabled = next.disabled = true;
  }

  function dismiss(focus: boolean) {
    clearTimeout(timer);
    clearTimeout(refreshTimer);
    writes.dispose();
    resize.dispose();
    reset();
    host.removeEventListener('focusin', returnToTerminal);
    host.removeEventListener('pointerdown', returnToTerminal);
    bar.remove();
    refreshKeys();
    if (focus) term.focus();
  }

  function returnToTerminal() {
    dismiss(false);
  }

  function find(direction = 0, refresh = false) {
    clearTimeout(timer);
    clearTimeout(refreshTimer);
    if (!engine || tab.closed || !bar.isConnected) return;
    if (!input.value) return reset();
    const light = effectiveTheme() === 'light';
    if (input.value !== lastQuery || stale) {
      const prior = input.value === lastQuery ? index : -1;
      reset();
      stale = false;
      lastQuery = input.value;
      hits = engine.scan(
        term.buffer.active,
        term.cols,
        lastQuery,
        matchCase.getAttribute('aria-pressed') === 'true'
      );
      more = hits.length > engine.matchLimit;
      if (more) hits.length = engine.matchLimit;
      if (!hits.length) {
        count.textContent = '无结果';
        count.classList.add('empty');
        return;
      }
      index = Math.min(prior, hits.length - 1);
      for (const hit of hits) {
        const mark = engine.decorate(term, hit, false, light);
        if (mark) marks.push(mark);
      }
    }
    if (!hits.length) return;
    index = index < 0 ? (direction < 0 ? hits.length - 1 : 0) : (index + direction + hits.length) % hits.length;
    const hit = hits[index];
    active?.dispose();
    active = engine.decorate(term, hit, true, light);
    term.select(hit.col, hit.row, hit.width);
    if (!refresh) term.scrollToLine(Math.max(0, hit.row - Math.floor(term.rows / 2)));
    bar.classList.toggle('near-start', hit.row - term.buffer.active.viewportY < 6);
    count.textContent = index + 1 + '/' + hits.length + (more ? '+' : '');
    previous.disabled = next.disabled = false;
  }

  function invalidate() {
    if (!lastQuery) return;
    stale = true;
    clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(() => {
      if (input.value === lastQuery) find(0, true);
    }, 200);
  }
  const writes = term.onWriteParsed(invalidate);
  const resize = term.onResize(invalidate);

  host.addEventListener('focusin', returnToTerminal);
  host.addEventListener('pointerdown', returnToTerminal);
  matchCase.addEventListener('click', () => {
    matchCase.setAttribute('aria-pressed', String(matchCase.getAttribute('aria-pressed') !== 'true'));
    reset();
    find();
  });
  bar.addEventListener('pointerdown', (event) => {
    if ((event.target as Element).closest('button')) event.preventDefault();
  });
  bar.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      dismiss(true);
    } else if (event.target === input && event.key === 'Enter') {
      event.preventDefault();
      find(event.shiftKey ? -1 : 1);
    }
  });
  function scheduleSearch(event: Event) {
    clearTimeout(timer);
    if (event instanceof InputEvent && event.isComposing) return;
    if (!input.value) reset();
    else timer = window.setTimeout(find, 100);
  }
  input.addEventListener('input', scheduleSearch);
  input.addEventListener('compositionend', scheduleSearch);
  reset();
  input.focus();
  import('./terminal-matches.js')
    .then((module) => {
      if (tab.closed || !bar.isConnected) return;
      engine = module;
      find();
    })
    .catch(() => {
      if (tab.closed || !bar.isConnected) return;
      dismiss(bar.contains(document.activeElement));
      notifyError(new Error('终端查找加载失败，请重试'));
    });
}
