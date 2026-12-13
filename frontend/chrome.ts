import { byId, utilityBody, utilityDialog } from './dom.js';
import { authState } from './state.js';
import { narrowScreen } from './sidebar.js';
import { scheduleFitAllVisibleTerminals } from './terminal-display.js';
import { openUtility } from './ui.js';

function showIdentity() {
  openUtility('连接信息');
  const node = authState.config.node;
  const info = document.createElement('dl');
  info.className = 'identity-list';
  for (const [name, value] of [
    ['服务名称', authState.config.title],
    ['主机', node?.name],
    ['地址', node?.ip || location.hostname],
    ['用户', node?.user],
    ['环境', node?.mode === 'host' ? '宿主机' : '容器'],
    ['访问地址', location.origin]
  ]) {
    const term = document.createElement('dt');
    term.textContent = name || '';
    const detail = document.createElement('dd');
    detail.textContent = value || '—';
    info.append(term, detail);
  }
  utilityBody.append(info);
}

export function setupChrome() {
  const toggle = byId('toolsButton');
  const menu = byId('toolsMenu');
  const visibility = (show: boolean) => {
    menu.hidden = !show;
    toggle.setAttribute('aria-expanded', String(show));
  };
  toggle.addEventListener('click', () => visibility(menu.hidden));
  menu.addEventListener('click', (event) => {
    const button = (event.target as Element).closest('button');
    if (button && !button.closest('.font-size-control')) visibility(false);
  });
  document.addEventListener('pointerdown', (event) => {
    const target = event.target as Element;
    if (!menu.hidden && !menu.contains(target) && !toggle.contains(target)) visibility(false);
  });
  document.addEventListener('focusin', (event) => {
    if (!menu.hidden && !menu.contains(event.target as Element) && event.target !== toggle) visibility(false);
  });
  document.addEventListener(
    'keydown',
    (event) => {
      if (menu.hidden || utilityDialog.open) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        visibility(false);
        toggle.focus();
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const items = [...menu.querySelectorAll<HTMLButtonElement>('button:enabled')].filter(
          (b) => b.offsetWidth
        );
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        const step = event.key === 'ArrowDown' ? 1 : -1;
        items[(i + step + items.length) % items.length]?.focus();
      }
    },
    true
  );
  byId('hostButton').addEventListener('click', showIdentity);
  const viewport = window.visualViewport;
  if (viewport) {
    const fit = () => {
      if (narrowScreen.matches && viewport.scale === 1) {
        document.documentElement.style.setProperty('--available-height', viewport.height + 'px');
        document.documentElement.style.setProperty('--available-top', viewport.offsetTop + 'px');
      } else {
        document.documentElement.style.removeProperty('--available-height');
        document.documentElement.style.removeProperty('--available-top');
      }
      scheduleFitAllVisibleTerminals();
    };
    viewport.addEventListener('resize', fit);
    viewport.addEventListener('scroll', fit);
    narrowScreen.addEventListener('change', fit);
    fit();
  }
}
