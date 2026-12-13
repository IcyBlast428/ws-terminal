import { notifyError } from './ui.js';
import { requestFile } from './documents.js';
import { RestoreQueue } from './restore-queue.js';
import { layoutRoot } from './dom.js';
import { createSplitDivider, setSplitRatio } from './drag.js';
import { openFile } from './file-view.js';
import { activateTab, createGroup, focusGroup, updateControls } from './layout.js';
import { normalizePath } from './paths.js';
import { authState, desktop, groups, tabs } from './state.js';
import { groupTabs } from './tabs.js';
import { scheduleFitAllVisibleTerminals } from './terminal-display.js';
import { type LayoutNode, type FileTab } from './types.js';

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
  const restored: FileTab[] = [];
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
    for (const value of Array.isArray(node.files) ? node.files.slice(0, 30) : []) {
      if (restored.length >= 30) break;
      const path = normalizePath(value);
      if (!path || path === '/' || path.length > 4096 || path.includes('\0')) continue;
      const tab = openFile(path, node.viewers?.[path] || 'auto');
      if (tab) restored.push(tab);
    }
    const members = groupTabs(group);
    const active = members.find((tab) => tab.type === 'file' && tab.path === node.active) ?? members.at(-1);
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
  loadRestoredFiles(restored);
  scheduleFitAllVisibleTerminals();
  updateControls();
}

// Create every pane before dispatching any reads. A newly selected tab goes to the
// front of the queue, and hidden binary previews do no I/O until first displayed.
function loadRestoredFiles(files: FileTab[]) {
  const slots = Math.min(2, Math.max(1, (authState.config.maxFilesystemRequests ?? 6) - 1));
  const queue = new RestoreQueue(slots);
  const visible = (tab: FileTab) => groups.get(tab.groupId)?.activeTabId === tab.id;
  for (const tab of files.sort((a, b) => Number(visible(b)) - Number(visible(a)))) {
    if (tab.previewOnly && !visible(tab)) {
      tab.deferred = { reveal: () => void requestFile(tab) };
      continue;
    }
    tab.deferred = {
      reveal: () => queue.prioritize(tab.id),
      cancel: () => queue.cancel(tab.id)
    };
    queue.add(tab.id, async () => {
      if (!tabs.has(tab.id)) return;
      await requestFile(tab, true, true);
    });
  }
  void queue.run(notifyError);
}
