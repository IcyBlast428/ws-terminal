import { hasFileConflict } from './document-content.js';
import { requestFile, saveFile, saveFileAs } from './documents.js';
import { showFileDiff, showHistory, showMerge } from './history.js';
import { WorkbenchIcons } from './icons.js';
import { showPicker } from './picker.js';
import { tabs } from './state.js';
import { downloadFile, showProperties } from './transfers.js';
import type { FileTab, PickerItem } from './types.js';
import { copyText, iconButton, notifyError } from './ui.js';
import { setFileViewer } from './viewer.js';

function showFileActions(tab: FileTab) {
  const busy = tab.loading || tab.saving || tab.pathChanging;
  const unavailable = busy || !tab.version;
  const items: PickerItem[] = [];
  if (!tab.previewOnly) {
    items.push(
      { label: '另存为', shortcut: 'Ctrl+Shift+S', action: () => saveFileAs(tab), disabled: unavailable },
      { label: '对比修改', action: () => showFileDiff(tab), disabled: unavailable },
      { label: '比较并合并', action: () => showMerge(tab), disabled: unavailable },
      { label: '历史版本', action: () => showHistory(tab), disabled: unavailable }
    );
    if (tab.viewer === 'text') {
      items.push(
        { label: '查找与替换', action: () => tab.editor.search(), disabled: unavailable },
        { label: '跳转行', action: () => tab.editor.gotoLine(), disabled: unavailable }
      );
    }
    // The same viewer choices remain accessible when the pane cannot fit the selector.
    for (const option of tab.viewerSelect.options) {
      if (!option.selected)
        items.push({
          label: '切换到' + option.label,
          action: () => setFileViewer(tab, option.value)
        });
    }
  }
  items.push(
    { label: '下载文件', action: () => downloadFile(tab.path), disabled: busy },
    { label: '重新读取文件', action: () => requestFile(tab), disabled: busy },
    { label: '文件属性', action: () => showProperties(tab.path) },
    {
      label: '复制路径',
      detail: tab.path,
      action: async () => {
        if (!(await copyText(tab.path))) throw new Error('复制失败，请在文件属性中手动复制路径');
      }
    }
  );
  const path = tab.path;
  showPicker(
    '文件操作',
    items.map((item) => ({
      ...item,
      action: () => {
        if (!tabs.has(tab.id) || tab.path !== path)
          throw new Error('文件已关闭或路径已改变，请重新打开文件操作');
        return item.action();
      }
    }))
  );
}

function textButton(label: string, action: () => unknown) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = label;
  el.addEventListener('click', action);
  return el;
}

export function installFileTools(tab: FileTab, toolbar: HTMLElement, feedback: HTMLElement) {
  const { saveButton, reloadButton, pathEl, viewerSelect } = tab;
  toolbar.setAttribute('role', 'group');
  toolbar.setAttribute('aria-label', '文件工具栏');
  const address = textButton('', () => showProperties(tab.path).catch(notifyError));
  address.className = 'file-address';
  address.setAttribute('aria-label', '文件属性');
  const pathTail = document.createElement('span');
  pathTail.className = 'file-path-tail';
  pathTail.append(pathEl);
  address.append(WorkbenchIcons('directory'), pathTail);
  const download = iconButton('download', '下载文件', () => downloadFile(tab.path));
  download.classList.add('file-download');
  const more = iconButton('more', '更多文件操作', () => showFileActions(tab));
  more.setAttribute('aria-haspopup', 'dialog');
  more.classList.add('file-more');
  reloadButton.replaceChildren(WorkbenchIcons('refresh'));
  reloadButton.addEventListener('click', () => requestFile(tab));
  toolbar.append(address);
  if (tab.previewOnly) {
    toolbar.append(tab.metaEl, download, reloadButton, more);
    return;
  }
  const compare = iconButton('compare', '对比修改', () => showFileDiff(tab));
  const history = iconButton('history', '历史版本', () => showHistory(tab).catch(notifyError));
  const search = iconButton('search', '查找与替换', () => tab.editor.search());
  const quick = document.createElement('div');
  quick.className = 'file-quick';
  quick.append(search, compare, history, download);
  saveButton.addEventListener('click', () => {
    if (hasFileConflict(tab)) void showMerge(tab).catch(notifyError);
    else void saveFile(tab);
  });
  toolbar.append(viewerSelect, quick, reloadButton, saveButton, more);
  const actions = document.createElement('div');
  actions.className = 'file-conflict-actions';
  const reread = textButton('重新读取', () => requestFile(tab));
  reread.setAttribute('aria-label', '重新读取文件');
  const saveAs = textButton('另存为', () => saveFileAs(tab));
  actions.append(saveAs, reread);
  tab.readyActions.push(search, compare, history, download, saveAs, reread);
  feedback.append(actions);
}
