import { showTerminalSearch } from './terminal-search.js';
import { hasFileConflict } from './document-content.js';
import { showMerge } from './history.js';
import { showPanel, narrowScreen } from './sidebar.js';
import { openLayoutMenu, toggleDock, locateTerminal, dockLabel } from './pane-actions.js';
import {
  navigateHistory,
  canNavigateHistory,
  showDirectoryHistory,
  loadDirectory,
  editDirectoryPath
} from './directory.js';
import { saveAllFiles, saveFile, saveFileAs } from './documents.js';
import { workspaceEl } from './dom.js';
import { showDrafts } from './drafts.js';
import { openFile } from './file-view.js';
import { activateTab, closeTab, setExplorerHidden, togglePin } from './layout.js';
import { openEntryDialog } from './mutations.js';
import { basename } from './paths.js';
import { showPicker } from './picker.js';
import { showSettingsDialog } from './settings.js';
import {
  appearance,
  authState,
  desktop,
  explorer,
  groups,
  recentFiles,
  tabs,
  directoryCache
} from './state.js';
import {
  focusedGroup,
  focusedTab,
  focusedTerminal,
  occupiedTerminalCount,
  orderedTabs,
  lastTab
} from './tabs.js';
import { createTerminal, renameTerminal, showSessions } from './terminal.js';
import type { PickerItem } from './types.js';
import { copyText, notifyError } from './ui.js';
import { toggleFocus } from './workspace.js';

interface Command extends PickerItem {
  id: string;
  enabled?: () => boolean;
}

function shortcutOptions() {
  const options = [{ label: '命令面板', shortcut: 'Ctrl+Shift+P' }];
  for (const { label, shortcut } of commands()) {
    if (shortcut) options.push({ label, shortcut });
  }
  return options;
}

export function showSettings(active = 'appearance') {
  showSettingsDialog(shortcutOptions, active);
}

export function showTabOverview() {
  const groupNumbers = new Map([...groups.keys()].map((id, index) => [id, index + 1]));
  const openPaths = new Set<string>();
  const entries: PickerItem[] = orderedTabs().map((tab) => {
    if (tab.type === 'file') openPaths.add(tab.path);
    return {
      kind: 'tab',
      label: tab.title + (tab.type === 'file' && tab.dirty ? ' · 未保存' : ''),
      detail: `${tab.type === 'file' ? (tab.pinned ? '已固定 · ' : '') + tab.path : '终端'} · 分屏 ${groupNumbers.get(tab.groupId) ?? 0}`,
      action: () => activateTab(tab.id)
    };
  });
  for (const path of recentFiles) {
    if (openPaths.has(path)) continue;
    entries.push({
      kind: 'file',
      label: basename(path),
      detail: `最近关闭 · ${path}`,
      disabled: !authState.authenticated,
      action: () => openFile(path)
    });
  }
  showPicker('标签总览', entries);
}

export function commands(): Command[] {
  const current = focusedTab();
  const file = current?.type === 'file' ? current : null;
  const terminal = focusedTerminal();
  const conflict = file && hasFileConflict(file);
  const fileReady = Boolean(
    authState.authenticated && file?.version && !file.saving && !file.loading && !file.pathChanging
  );
  const canCreate = () => authState.authenticated && occupiedTerminalCount() < authState.config.maxSessions;
  function cycle(step: number) {
    const order = orderedTabs();
    if (!order.length) return;
    const index = current ? order.indexOf(current) : -1;
    activateTab(order[index < 0 ? 0 : (index + step + order.length) % order.length].id);
  }
  return [
    {
      id: 'terminal.new',
      label: '新建终端',
      shortcut: 'Ctrl+Alt+T',
      enabled: canCreate,
      action: () => createTerminal()
    },
    {
      id: 'terminal.here',
      label: '在当前目录新建终端',
      enabled: canCreate,
      action: () => createTerminal(focusedGroup(), null, explorer.currentCwd)
    },
    {
      id: 'terminal.search',
      label: '查找终端输出',
      shortcut: 'Ctrl+Shift+F',
      enabled: () => Boolean(terminal && authState.authenticated),
      action: () => {
        if (terminal && !terminal.closed) showTerminalSearch(terminal);
      }
    },
    {
      id: 'terminal.rename',
      label: '重命名终端',
      enabled: () => Boolean(focusedTerminal()),
      action: () => renameTerminal()
    },
    {
      id: 'file.save',
      label: '保存当前文件',
      shortcut: appearance.preferences.keymap === 'emacs' ? 'Ctrl+X Ctrl+S' : 'Ctrl+S',
      enabled: () => fileReady && Boolean(file?.dirty),
      action: () => file && saveFile(file)
    },
    {
      id: 'file.merge',
      label: '比较并合并',
      enabled: () => fileReady && Boolean(conflict),
      action: () => file && showMerge(file)
    },
    {
      id: 'file.save-as',
      label: '另存为',
      shortcut: 'Ctrl+Shift+S',
      enabled: () => fileReady,
      action: () => file && saveFileAs(file)
    },
    {
      id: 'file.save-all',
      label: '保存全部',
      shortcut: 'Ctrl+Alt+S',
      enabled: () =>
        authState.authenticated && [...tabs.values()].some((tab) => tab.type === 'file' && tab.dirty),
      action: saveAllFiles
    },
    {
      id: 'file.new',
      label: '新建文件',
      enabled: () => authState.authenticated,
      action: () => openEntryDialog('create-file', explorer.currentCwd)
    },
    {
      id: 'folder.new',
      label: '新建目录',
      enabled: () => authState.authenticated,
      action: () => openEntryDialog('create-directory', explorer.currentCwd)
    },
    {
      id: 'folder.back',
      label: '后退到上一目录',
      shortcut: 'Ctrl+Alt+[',
      enabled: () => canNavigateHistory(-1),
      action: () => navigateHistory(-1)
    },
    {
      id: 'folder.forward',
      label: '前进到下一目录',
      shortcut: 'Ctrl+Alt+]',
      enabled: () => canNavigateHistory(1),
      action: () => navigateHistory(1)
    },
    {
      id: 'folder.history',
      label: '最近目录与收藏',
      enabled: () => authState.authenticated,
      action: showDirectoryHistory
    },
    {
      id: 'folder.path',
      label: '跳转目录',
      shortcut: 'Ctrl+Alt+L',
      enabled: () => authState.authenticated,
      action: () => {
        showPanel('files');
        editDirectoryPath();
      }
    },
    {
      id: 'folder.copy-path',
      label: '复制当前目录路径',
      enabled: () => authState.authenticated,
      action: () => copyText(explorer.currentCwd)
    },
    {
      id: 'folder.refresh',
      label: '刷新当前目录',
      enabled: () => authState.authenticated,
      action: () => loadDirectory(explorer.currentCwd, true)
    },
    {
      id: 'terminal.locate',
      label: '定位到终端目录',
      enabled: () => Boolean(focusedTerminal()?.cwd),
      action: locateTerminal
    },
    { id: 'view.files', label: '浏览文件', action: () => showPanel('files') },
    {
      id: 'view.layout',
      label: '标签与分屏',
      enabled: () => Boolean(focusedTab()),
      action: () => openLayoutMenu(focusedGroup())
    },
    {
      id: 'view.dock',
      label: dockLabel(focusedGroup()),
      enabled: () => !narrowScreen.matches && Boolean(focusedTab()),
      action: () => toggleDock(focusedGroup())
    },
    { id: 'view.tabs', label: '标签总览', shortcut: 'Ctrl+Alt+P', action: showTabOverview },
    { id: 'view.settings', label: '设置', shortcut: 'Ctrl+,', action: showSettings },
    {
      id: 'view.focus',
      label: desktop.focusMode ? '恢复分屏布局' : '专注当前分屏',
      shortcut: 'Ctrl+Alt+M',
      action: () => toggleFocus()
    },
    {
      id: 'view.sidebar',
      label: '显示或隐藏侧栏',
      shortcut: 'Ctrl+Alt+B',
      action: () => setExplorerHidden(!workspaceEl.classList.contains('explorer-hidden'))
    },
    { id: 'view.sessions', label: '终端会话', enabled: () => authState.authenticated, action: showSessions },
    {
      id: 'view.drafts',
      label: '短期草稿',
      enabled: () => authState.authenticated,
      action: () => showDrafts(openFile)
    },
    {
      id: 'tab.previous',
      label: '上一个标签',
      shortcut: 'Ctrl+Alt+←',
      enabled: () => tabs.size > 1,
      action: () => cycle(-1)
    },
    {
      id: 'tab.next',
      label: '下一个标签',
      shortcut: 'Ctrl+Alt+→',
      enabled: () => tabs.size > 1,
      action: () => cycle(1)
    },
    {
      id: 'tab.last',
      label: '切回刚才的标签',
      shortcut: 'Ctrl+Alt+E',
      enabled: () => Boolean(lastTab()),
      action: () => {
        const previous = lastTab();
        if (previous) activateTab(previous.id);
      }
    },
    {
      id: 'tab.pin',
      label: file?.pinned ? '取消固定文件' : '固定当前文件',
      enabled: () => Boolean(file),
      action: () => file && togglePin(file)
    },
    {
      id: 'tab.close',
      label: '关闭当前标签',
      shortcut: 'Ctrl+Alt+W',
      enabled: () => Boolean(focusedTab()),
      action: () => {
        const tab = focusedTab();
        if (tab) closeTab(tab.id);
      }
    },
    {
      id: 'tab.reopen',
      label: '重新打开最近关闭的文件',
      enabled: () => authState.authenticated && recentFiles.length > 0,
      action: () => openFile(recentFiles[0])
    }
  ];
}

export function runCommand(id: string) {
  const command = commands().find((command) => command.id === id);
  if (!command || (command.enabled && !command.enabled())) return;
  Promise.resolve().then(command.action).catch(notifyError);
}

export function showCommands() {
  const items: PickerItem[] = commands().map((command) => ({
    ...command,
    kind: 'command',
    disabled: command.enabled ? !command.enabled() : false
  }));
  if (authState.authenticated) {
    const open = new Set<string>();
    for (const tab of orderedTabs()) {
      if (tab.type === 'file') open.add(tab.path);
      items.push({
        kind: 'tab',
        label: tab.title,
        detail: tab.type === 'file' ? tab.path : '已打开的终端',
        action: () => activateTab(tab.id)
      });
    }
    const entries = directoryCache.get(explorer.currentCwd)?.entries ?? [];
    const paths = new Set([
      ...recentFiles,
      ...entries.filter((entry) => entry.type === 'file').map((entry) => entry.path)
    ]);
    for (const path of paths)
      if (!open.has(path))
        items.push({ kind: 'file', label: basename(path), detail: path, action: () => openFile(path) });
  }
  showPicker('命令面板', items);
}
