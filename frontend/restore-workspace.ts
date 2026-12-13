import { layoutRoot } from './dom.js';
import { createSplitDivider, setSplitRatio } from './drag.js';
import { openFile } from './file-view.js';
import { activateTab, createGroup, focusGroup, updateControls } from './layout.js';
import { normalizePath } from './paths.js';
import { authState, desktop, groups, tabs } from './state.js';
import { groupTabs } from './tabs.js';
import { scheduleFitAllVisibleTerminals } from './terminal-display.js';
import { type LayoutNode } from './types.js';

export function restoreWorkspace() {
  if (desktop.restoredWorkspace) return;
  desktop.restoredWorkspace = true;
  let saved: LayoutNode | null;
  try {
    saved = JSON.parse(
      localStorage.getItem(`ws-terminal-layout:${authState.config.node?.name || location.host}`) || 'null'
    );
  } catch {
    return;
  }
  if (!saved || tabs.size) return;
  let restoredFiles = 0;
  let restoredGroups = 0;
  desktop.restoringLayout = true;
  const build = (node: LayoutNode, depth = 0): HTMLElement => {
    if (!node || depth > 8 || ++restoredGroups > 16) return createGroup(false).element;
    if (node.type === 'split' && Array.isArray(node.children) && node.children.length === 2) {
      const split = document.createElement('div');
      split.className = `split-layout ${node.horizontal ? 'horizontal' : 'vertical'}`;
      split.append(
        build(node.children[0], depth + 1),
        createSplitDivider(split, node.horizontal),
        build(node.children[1], depth + 1)
      );
      requestAnimationFrame(() =>
        setSplitRatio(split, Math.max(0.1, Math.min(0.9, Number(node.ratio) || 0.5)))
      );
      return split;
    }
    const group = createGroup(false);
    focusGroup(group);
    if (node.type !== 'group') return group.element;
    for (const value of Array.isArray(node.files) ? node.files : []) {
      if (restoredFiles++ >= 30) break;
      if (normalizePath(value)) openFile(value, node.viewers?.[value] || 'auto');
    }
    const active = groupTabs(group).find((tab) => tab.type === 'file' && tab.path === node.active);
    if (active) activateTab(active.id);
    return group.element;
  };
  groups.clear();
  layoutRoot.replaceChildren();
  try {
    layoutRoot.append(build(saved));
  } finally {
    desktop.restoringLayout = false;
  }
  scheduleFitAllVisibleTerminals();
  updateControls();
}
