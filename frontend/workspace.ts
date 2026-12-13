import { layoutRoot } from './dom.js';
import { WorkbenchIcons } from './icons.js';
import { authState, desktop, groups } from './state.js';
import { activeTabInGroup, focusedGroup, groupTabs } from './tabs.js';
import { scheduleFitAllVisibleTerminals } from './terminal-display.js';
import type { LayoutNode, FileTab, EditorPosition } from './types.js';

function position(tab: FileTab): EditorPosition | undefined {
  if (tab.dirty || tab.viewer !== 'text' || tab.error) return;
  if (tab.resumePosition) return tab.resumePosition;
  if (!tab.version) return;
  const view = tab.editor.getViewState();
  return view && { version: tab.version, ...view };
}

export function layoutSnapshot(element: Element | null): LayoutNode | null {
  if (!(element instanceof HTMLElement)) return null;
  if (element.classList.contains('split-group')) {
    const group = groups.get(element.dataset.groupId || '');
    if (!group) return null;
    const files = groupTabs(group).filter((tab) => tab.type === 'file');
    const active = activeTabInGroup(group);
    return {
      type: 'group',
      files: files.map((tab) => tab.path),
      focused: group === focusedGroup(),
      pinned: files.filter((tab) => tab.pinned).map((tab) => tab.path),
      positions: Object.fromEntries(
        files.flatMap((tab) => {
          const saved = position(tab);
          return saved ? [[tab.path, saved]] : [];
        })
      ),
      viewers: Object.fromEntries(files.map((tab) => [tab.path, tab.viewer])),
      active: active?.type === 'file' ? active.path : null
    };
  }
  if (!element.classList.contains('split-layout')) return null;
  return {
    type: 'split',
    horizontal: element.classList.contains('horizontal'),
    ratio: Number(element.dataset.ratio || 0.5),
    children: [...element.children]
      .filter((child) => !child.classList.contains('split-divider'))
      .map(layoutSnapshot)
      .filter((child) => child !== null)
  };
}

export function saveWorkspace() {
  if (desktop.restoringLayout || !desktop.restoredWorkspace || authState.loggingOut || !authState.authenticated)
    return;
  try {
    localStorage.setItem(
      `ws-terminal-layout:${authState.config.node?.name || location.host}`,
      JSON.stringify(layoutSnapshot(layoutRoot.firstElementChild))
    );
  } catch {
    /* Browser storage is optional. */
  }
}

export function scheduleWorkspaceSave() {
  if (desktop.restoringLayout || !desktop.restoredWorkspace || authState.loggingOut) return;
  clearTimeout(desktop.layoutSaveTimer);
  desktop.layoutSaveTimer = window.setTimeout(saveWorkspace, 200);
}

export function restoreFocus() {
  if (!desktop.focusMode) return;
  const group = groups.get(desktop.focusMode.groupId);
  group?.element.classList.remove('focus-target');
  if (group) {
    group.maximize.title = '专注当前分屏';
    group.maximize.setAttribute('aria-label', group.maximize.title);
    group.maximize.replaceChildren(WorkbenchIcons('maximize'));
  }
  desktop.focusMode = null;
  layoutRoot.classList.remove('focus-mode');
  scheduleFitAllVisibleTerminals();
}

export function positionFocusedGroup() {
  if (!desktop.focusMode) return;
  const rect = layoutRoot.getBoundingClientRect();
  const element = groups.get(desktop.focusMode.groupId)?.element;
  if (!element) return;
  for (const [name, value] of Object.entries({
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height
  }))
    element.style.setProperty(`--focus-${name}`, `${value}px`);
}

export function toggleFocus(group = focusedGroup()) {
  if (!group) return;
  if (desktop.focusMode?.groupId === group.id) {
    restoreFocus();
    return;
  }
  restoreFocus();
  desktop.focusMode = { groupId: group.id };
  layoutRoot.classList.add('focus-mode');
  group.element.classList.add('focus-target');
  group.maximize.title = '恢复分屏布局';
  group.maximize.setAttribute('aria-label', group.maximize.title);
  group.maximize.replaceChildren(WorkbenchIcons('minimize'));
  positionFocusedGroup();
  scheduleFitAllVisibleTerminals();
}
