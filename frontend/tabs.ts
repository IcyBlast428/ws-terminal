import { desktop, groups, tabs } from './state.js';
import { type Group } from './types.js';

export function terminalTabs() {
  return [...tabs.values()].filter((tab) => tab.type === 'terminal');
}

export function occupiedTerminalCount() {
  return terminalTabs().filter(
    (tab) => tab.sessionId || tab.socket || tab.tabEl.dataset.connection === 'pending'
  ).length;
}

export function groupTabs(group: Group) {
  return [...tabs.values()].filter((tab) => tab.groupId === group.id);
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
