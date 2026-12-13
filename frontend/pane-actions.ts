import { showTerminalSearch } from './terminal-search.js';
import { navigateDirectory } from './directory.js';
import { splitGroup } from './drag.js';
import { activateTab, focusGroup, moveTabToGroup, shiftTab, togglePin, closeCleanSiblings } from './layout.js';
import { showPicker } from './picker.js';
import { chooseDockFile, narrowScreen, showPanel } from './sidebar.js';
import { desktop, groups, tabs } from './state.js';
import {
  activeTabInGroup,
  focusedGroup,
  focusedTerminal,
  groupTabs,
  terminalTabs,
  isPinned,
  cleanSiblings,
  orderedTabs
} from './tabs.js';
import { createTerminal, renameTerminal } from './terminal.js';
import type { Group, PickerItem, Tab } from './types.js';
import { restoreFocus, toggleFocus } from './workspace.js';

export function locateTerminal() {
  const path = focusedTerminal()?.cwd;
  if (!path) return;
  showPanel('files');
  navigateDirectory(path);
}

// A dock is a normal vertical split with an editor above one terminal.
// Use the live layout instead of duplicating tab ownership or persisting another mode.
function dockPair(group: Group) {
  const parent = group.element.parentElement;
  if (!parent?.classList.contains('vertical')) return;
  const top = groups.get((parent.firstElementChild as HTMLElement)?.dataset.groupId || '');
  const bottom = groups.get((parent.lastElementChild as HTMLElement)?.dataset.groupId || '');
  if (!top || !bottom) return;
  const editor = activeTabInGroup(top);
  const term = activeTabInGroup(bottom);
  if (editor?.type === 'file' && term?.type === 'terminal' && groupTabs(bottom).length === 1)
    return { top, editor, term };
}

function partner(group: Group) {
  const tab = activeTabInGroup(group);
  if (!tab) return;
  const candidates = [...groupTabs(group).reverse(), ...Array.from(tabs.values()).reverse()];
  return candidates.find((item) => item.type !== tab.type);
}

export function dockLabel(group: Group | null | undefined) {
  if (!group) return '编辑与终端联动';
  if (dockPair(group)) return '收起底部终端';
  const tab = activeTabInGroup(group);
  if (tab?.type === 'terminal' && !partner(group)) return '选择文件并在上方编辑';
  if (tab?.type === 'file' && !terminalTabs().length) return '在下方新建终端';
  return '上方编辑，下方终端';
}

export function updateDockButtons() {
  for (const group of groups.values()) {
    const button = group.element.querySelector<HTMLButtonElement>('.group-dock')!;
    button.hidden = !activeTabInGroup(group);
    button.classList.toggle('paired', Boolean(dockPair(group)));
    const text = dockLabel(group);
    button.title = text;
    button.setAttribute('aria-label', text);
  }
}

// Consume a pending request only when a file is deliberately opened in this group.
export function onFileOpen(id: string | null, tab: Tab | undefined) {
  if (!id || !tab || narrowScreen.matches) return;
  const terminal = tabs.get(id);
  const owner = groups.get(tab.groupId);
  if (owner && terminal?.type === 'terminal' && terminal.groupId === owner.id) pair(owner, tab, terminal);
}

function pair(group: Group, editor: Tab, terminal: Tab) {
  if (!tabs.has(editor.id) || !tabs.has(terminal.id)) return;
  restoreFocus();
  activateTab(editor.id);
  splitGroup(group, 'bottom', terminal.id, 0.64);
  activateTab(editor.id);
  updateDockButtons();
}

export function toggleDock(group: Group | null | undefined) {
  if (!group || narrowScreen.matches) return;
  const active = activeTabInGroup(group);
  if (!active) return;
  const previous = dockPair(group);
  if (previous) {
    restoreFocus();
    moveTabToGroup(previous.term.id, previous.top);
    activateTab(previous.editor.id);
    return;
  }
  const other = partner(group);
  if (active.type === 'file') {
    const terminal = other || createTerminal(group);
    if (terminal) pair(group, active, terminal);
  } else if (other) {
    const top = groups.get(other.groupId);
    if (top) pair(top, other, active);
  } else {
    chooseDockFile(active.id);
  }
}

function splitTab(group: Group, side: 'right' | 'bottom') {
  const tab = activeTabInGroup(group);
  if (!tab || narrowScreen.matches) return;
  restoreFocus();
  const target = groupTabs(group).length > 1 ? tab : createTerminal(group);
  if (target) splitGroup(group, side, target.id);
}

export function openLayoutMenu(group: Group | null | undefined = focusedGroup()) {
  if (!group) return;
  focusGroup(group);
  const tab = activeTabInGroup(group);
  const items: PickerItem[] = [];
  if (tab?.type === 'terminal')
    items.push(
      {
        label: '查找终端输出',
        shortcut: 'Ctrl+Shift+F',
        action: () => {
          if (!tab.closed) showTerminalSearch(tab);
        }
      },
      { label: '重命名终端', action: () => renameTerminal(tab) }
    );
  if (tab?.type === 'file')
    items.push({ label: tab.pinned ? '取消固定文件' : '固定当前文件', action: () => togglePin(tab) });
  if (tab) {
    const peers = groupTabs(group).filter((other) => isPinned(other) === isPinned(tab));
    if (peers.indexOf(tab) > 0) items.push({ label: '向左移动标签', action: () => shiftTab(tab, -1) });
    if (peers.indexOf(tab) < peers.length - 1)
      items.push({ label: '向右移动标签', action: () => shiftTab(tab, 1) });
    const count = cleanSiblings(tab).length;
    if (count)
      items.push({
        label: '关闭其他无修改文件（' + count + '）',
        detail: '保留固定文件、未保存内容和终端',
        action: () => closeCleanSiblings(tab)
      });
  }
  if (!narrowScreen.matches && tab) {
    const move = groupTabs(group).length > 1;
    items.push(
      { label: dockLabel(group), action: () => toggleDock(group) },
      { label: move ? '将当前标签移到右侧分屏' : '在右侧分屏新建终端', action: () => splitTab(group, 'right') },
      {
        label: move ? '将当前标签移到下方分屏' : '在下方分屏新建终端',
        action: () => splitTab(group, 'bottom')
      },
      {
        label: desktop.focusMode ? '恢复分屏布局' : '专注当前分屏',
        shortcut: 'Ctrl+Alt+M',
        action: () => toggleFocus(group)
      }
    );
  }
  if (tab)
    for (const destination of groups.values()) {
      if (destination === group) continue;
      items.push({
        label: '移动到分屏 ' + ([...groups.values()].indexOf(destination) + 1),
        detail: activeTabInGroup(destination)?.title,
        action: () => moveTabToGroup(tab.id, destination)
      });
    }
  for (const entry of orderedTabs()) {
    items.push({
      label: entry.title,
      detail: entry.type === 'file' ? entry.path : '终端',
      action: () => activateTab(entry.id)
    });
  }
  if (!items.length) items.push({ label: '新建终端', action: () => createTerminal(group) });
  showPicker('标签与分屏', items);
}
