import { desktop, groups, tabs, recentTabIds } from './state.js';
import type { Group, Tab, FileTab } from './types.js';

export function terminalTabs() {
  return [...tabs.values()].filter((tab) => tab.type === 'terminal');
}

export function occupiedTerminalCount() {
  return terminalTabs().filter(
    (tab) => tab.sessionId || tab.socket || tab.tabEl.dataset.connection === 'pending'
  ).length;
}

export function groupTabs(group: Group) {
  return group.tabIds.map((id) => tabs.get(id)).filter((tab): tab is Tab => Boolean(tab));
}

export function focusedGroup() {
  return desktop.focusedGroupId ? groups.get(desktop.focusedGroupId) : null;
}

export function activeTabInGroup(group: Group | null | undefined) {
  return group && group.activeTabId ? tabs.get(group.activeTabId) : null;
}

export function focusedTab() {
  return activeTabInGroup(focusedGroup());
}

export function focusedTerminal() {
  const tab = focusedTab();
  return tab && tab.type === 'terminal' ? tab : null;
}

export function orderedTabs() {
  return [...groups.values()].flatMap(groupTabs);
}

export function isPinned(tab: Tab) {
  return tab.type === 'file' && tab.pinned === true;
}

export function lastTab(group?: Group) {
  for (const id of recentTabIds) {
    const tab = tabs.get(id);
    if (tab && (group ? tab.groupId === group.id : tab !== focusedTab())) return tab;
  }
}

export function forgetTab(id: string) {
  const index = recentTabIds.indexOf(id);
  if (index >= 0) recentTabIds.splice(index, 1);
}

export function pinBoundary(members: Tab[]) {
  return members.filter(isPinned).length;
}

// The index is relative to the remaining tabs, whether moving here or reordering.
export function insertionIndex(members: Tab[], tab: Tab, index?: number) {
  const boundary = pinBoundary(members);
  if (isPinned(tab)) return Math.max(0, Math.min(boundary, index ?? boundary));
  return Math.max(boundary, Math.min(members.length, index ?? members.length));
}

export function cleanSiblings(tab: Tab) {
  const group = groups.get(tab.groupId);
  return group
    ? groupTabs(group).filter(
        (other): other is FileTab =>
          other !== tab &&
          other.type === 'file' &&
          !other.pinned &&
          !other.loading &&
          !other.dirty &&
          !other.saving &&
          !other.pathChanging &&
          !other.closePending &&
          !other.error &&
          !other.draftNotice &&
          !other.externalContent
      )
    : [];
}
