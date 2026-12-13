import { byId } from './dom.js';
import { WorkbenchEditor } from './editor.js';
import { updateEditorStatus } from './editor-status.js';
import { authState, tabs } from './state.js';
import { focusedTab } from './tabs.js';
import type { FileTab } from './types.js';
import { formatBytes, setStatus } from './ui.js';
import { WorkbenchModel } from './workbench-model.js';

export function applyEditorContent(fileTab: FileTab, content: string) {
  fileTab.format = WorkbenchModel.parseDocument(content);
  if (fileTab.editor.value === fileTab.format.text) return;
  fileTab.applyingContent = true;
  try {
    fileTab.editor.value = fileTab.format.text;
  } finally {
    fileTab.applyingContent = false;
  }
}

export function applyDiskContent(fileTab: FileTab, content: string) {
  fileTab.diskContent = content;
  fileTab.draftBaseVersion = null;
  applyEditorContent(fileTab, content);
}

export function serializedContent(fileTab: FileTab) {
  return WorkbenchModel.serializeDocument(fileTab.format, fileTab.editor.value, WorkbenchEditor.diffLines);
}

export function hasFileConflict(tab: FileTab) {
  return Boolean(tab.draftBaseVersion || tab.externalContent);
}

function fileState(tab: FileTab) {
  if (tab.loading) return '读取中';
  if (tab.saving) return '保存中';
  if (tab.pathChanging) return '路径更改中';
  if (hasFileConflict(tab)) return '版本冲突';
  if (!tab.version) return '读取失败';
  return tab.dirty ? '未保存' : '已保存';
}

export function renderFile(fileTab: FileTab) {
  const busy = fileTab.loading || fileTab.saving || fileTab.pathChanging;
  fileTab.reloadButton.disabled = Boolean(busy);
  if (fileTab.previewOnly) {
    fileTab.editor.hidden = true;
    fileTab.statusEl.hidden = true;
    fileTab.saveButton.disabled = true;
    fileTab.metaEl.textContent = formatBytes(fileTab.size);
    return;
  }
  fileTab.editor.hidden = fileTab.loading || Boolean(fileTab.error && !fileTab.version);
  if (fileTab.viewer !== 'text') fileTab.editor.hidden = true;
  if (fileTab.previewEl) fileTab.previewEl.hidden = fileTab.viewer === 'text';
  if (fileTab.editorStatus) fileTab.editorStatus.hidden = fileTab.viewer !== 'text';
  fileTab.statusEl.hidden = fileTab.viewer !== 'text' || !fileTab.editor.hidden;
  fileTab.statusEl.className = `file-status${fileTab.error ? ' error' : ''}`;
  fileTab.statusEl.textContent = fileTab.loading ? '正在读取文件' : fileTab.error;
  fileTab.editor.disabled = Boolean(busy);
  const conflict = hasFileConflict(fileTab);
  const ready = Boolean(fileTab.version && !busy);
  fileTab.pane.classList.toggle('has-conflict', conflict);
  fileTab.pane.classList.toggle('previewing', fileTab.viewer !== 'text');
  fileTab.pane.classList.toggle('read-failed', Boolean(fileTab.error && !fileTab.version));
  fileTab.saveButton.disabled = !ready || (!fileTab.dirty && !conflict);
  fileTab.saveButton.textContent = fileTab.saving ? '保存中' : conflict ? '比较并合并' : '保存';
  fileTab.saveButton.classList.toggle('dirty', fileTab.dirty || conflict);
  for (const button of fileTab.readyActions) button.disabled = !ready;
  const state = fileState(fileTab);
  if (fileTab.health.textContent !== state) fileTab.health.textContent = state;
  fileTab.health.classList.toggle('pending', fileTab.dirty || conflict);
  fileTab.selectEl?.classList.toggle('dirty', fileTab.dirty);
  fileTab.metaEl.textContent =
    fileTab.loading || !fileTab.version
      ? ''
      : [
          formatBytes(fileTab.size),
          fileTab.format.mixed
            ? '混合换行'
            : { '\r\n': 'CRLF', '\n': 'LF', '\r': 'CR' }[fileTab.format.lineEnding],
          fileTab.format.bom ? 'UTF-8 BOM' : 'UTF-8'
        ].join(' · ');
  const message = fileTab.error || fileTab.message;
  fileTab.messageEl.hidden = !message || !fileTab.version || (fileTab.viewer === 'text' && message === state);
  if (fileTab.messageEl.textContent !== message) fileTab.messageEl.textContent = message;
  fileTab.messageEl.classList.toggle('error', Boolean(fileTab.error && !conflict));
  if (fileTab.viewer !== 'text' && !fileTab.version && (fileTab.loading || fileTab.error))
    fileTab.previewEl.textContent = fileTab.loading ? '正在读取文件' : fileTab.error;
  updateEditorStatus(fileTab);
  byId<HTMLButtonElement>('saveAllButton').disabled =
    !authState.authenticated ||
    ![...tabs.values()].some((tab) => tab.type === 'file' && tab.dirty && !tab.saving);
  if (focusedTab()?.id === fileTab.id) {
    setStatus(
      authState.authenticated ? 'ready' : 'pending',
      authState.authenticated ? `文本文件 · ${fileTab.path}` : '登录已过期，编辑内容已保留'
    );
  }
}
