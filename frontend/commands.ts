import { showPanel, narrowScreen } from './sidebar.js';
import { openLayoutMenu, toggleDock, locateTerminal, dockLabel } from './pane-actions.js';
import { loadDirectory, editDirectoryPath } from './directory.js';
import { saveAllFiles, saveFile, saveFileAs } from './documents.js';
import { workspaceEl } from './dom.js';
import { showDrafts } from './drafts.js';
import { openFile } from './file-view.js';
import { activateTab, closeTab, setExplorerHidden } from './layout.js';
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
import { focusedGroup, focusedTab, focusedTerminal, occupiedTerminalCount } from './tabs.js';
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
  const entries: PickerItem[] = [...tabs.values()].map((tab) => {
    if (tab.type === 'file') openPaths.add(tab.path);
    return {
      label: tab.title + (tab.type === 'file' && tab.dirty ? ' · 未保存' : ''),
      detail: `${tab.type === 'file' ? tab.path : '终端'} · 分屏 ${groupNumbers.get(tab.groupId) ?? 0}`,
      action: () => activateTab(tab.id)
    };
  });
  for (const path of recentFiles) {
    if (openPaths.has(path)) continue;
    entries.push({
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
  return [
    {
      id: 'terminal.new',
      label: '新建终端',
      shortcut: 'Ctrl+Alt+T',
      enabled: () => authState.authenticated && occupiedTerminalCount() < authState.config.maxSessions,
      action: () => createTerminal()
    },
    {
      id: 'terminal.here',
      label: '在当前目录新建终端',
      enabled: () => authState.authenticated,
      action: () => createTerminal(focusedGroup(), null, explorer.currentCwd)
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
      enabled: () => authState.authenticated && Boolean(file?.dirty && !file.saving),
      action: () => file && saveFile(file)
    },
    {
      id: 'file.save-as',
      label: '另存为',
      shortcut: 'Ctrl+Shift+S',
      enabled: () => authState.authenticated && Boolean(file?.version && !file.saving),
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
    disabled: command.enabled ? !command.enabled() : false
  }));
  if (authState.authenticated) {
    const open = new Set<string>();
    for (const tab of tabs.values()) {
      if (tab.type === 'file') open.add(tab.path);
      items.push({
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
      if (!open.has(path)) items.push({ label: basename(path), detail: path, action: () => openFile(path) });
  }
  showPicker('命令面板', items);
}
