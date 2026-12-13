import type { DirectoryEntry } from '../shared/filesystem.js';
import { renderFile } from './document-content.js';
import { requestFile, saveFile } from './documents.js';
import { scheduleDraft } from './drafts.js';
import { WorkbenchEditor } from './editor.js';
import { installFileTools } from './file-tools.js';
import { updateEditorStatus } from './editor-status.js';
import { activateTab, closeTab, makeTabChrome } from './layout.js';
import { basename, containsPath, normalizePath } from './paths.js';
import { showPicker } from './picker.js';
import { WorkbenchPreferences } from './preferences.js';
import { WorkbenchPreview } from './previews.js';
import { setFileFontSize } from './settings.js';
import { appearance, changingPaths, desktop, groups, tabs } from './state.js';
import { focusedGroup } from './tabs.js';
import type { FileTab } from './types.js';
import { notifyError } from './ui.js';
import { refreshPreview, setFileViewer, viewerLabels, viewerOptions } from './viewer.js';
import { WorkbenchModel } from './workbench-model.js';
import { scheduleWorkspaceSave } from './workspace.js';

export function openFile(value: string, viewer = 'auto') {
  const filePath = normalizePath(value);
  if (!filePath) {
    return;
  }
  const existing = [...tabs.values()].find(
    (tab): tab is FileTab => tab.type === 'file' && tab.path === filePath
  );
  if (existing) {
    if (desktop.restoringLayout) return;
    activateTab(existing.id);
    if (viewer !== 'auto') setFileViewer(existing, viewer);
    return existing;
  }
  if ([...changingPaths].some((path) => containsPath(path, filePath))) {
    notifyError(new Error('文件路径正在变化，请稍后重试'));
    return;
  }
  const group = focusedGroup() || groups.values().next().value;
  if (!group) return;
  const id = `tab-${++desktop.tabCounter}`;
  const pane = document.createElement('section');
  pane.className = 'workbench-pane file-pane';
  pane.setAttribute('role', 'tabpanel');
  const toolbar = document.createElement('div');
  toolbar.className = 'file-toolbar';
  const pathEl = document.createElement('span');
  pathEl.className = 'file-path';
  pathEl.dir = 'ltr';
  pathEl.textContent = filePath;
  pathEl.title = filePath;
  const meta = document.createElement('span');
  meta.className = 'file-meta';
  const reload = document.createElement('button');
  reload.type = 'button';
  reload.className = 'icon-button refresh-icon';
  reload.title = '重新读取文件';
  reload.setAttribute('aria-label', '重新读取文件');
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'save-button';
  save.textContent = '保存';
  const kind = WorkbenchPreview.kind(filePath);
  const options = viewerOptions(kind);
  const initialViewer = options.find((option) => option === viewer) ?? kind;
  const viewerSelect = document.createElement('select');
  viewerSelect.setAttribute('aria-label', '打开方式');
  viewerSelect.className = 'viewer-select';
  for (const value of options) viewerSelect.add(new Option(viewerLabels[value], value));
  viewerSelect.value = initialViewer;
  const editor = WorkbenchEditor.create(filePath, `${basename(filePath)} 文件内容`);
  editor.style.fontSize = `${appearance.fileFontSize}px`;
  const status = document.createElement('div');
  status.className = 'file-status';
  const feedback = document.createElement('div');
  feedback.className = 'file-feedback';
  const message = document.createElement('div');
  message.className = 'file-message';
  message.setAttribute('role', 'status');
  message.hidden = true;
  feedback.append(message);
  const preview = document.createElement('div');
  preview.className = 'file-preview';
  preview.hidden = true;
  const editorStatus = document.createElement('div');
  editorStatus.className = 'editor-statusbar';
  const cursor = document.createElement('span');
  cursor.className = 'cursor-position';
  cursor.setAttribute('aria-live', 'off');
  const languageSelect = document.createElement('select');
  languageSelect.setAttribute('aria-label', '文件语言');
  for (const [value, name] of Object.entries(WorkbenchPreferences.languages)) {
    languageSelect.add(new Option(name, value));
  }
  const health = document.createElement('span');
  health.className = 'file-health';
  health.setAttribute('role', 'status');
  editorStatus.append(health, cursor, meta, languageSelect);
  pane.append(toolbar, editor, status, feedback, preview, editorStatus);
  group.panes.append(pane);
  const fileTab: FileTab = {
    id,
    groupId: group.id,
    type: 'file',
    title: basename(filePath),
    path: filePath,
    pane,
    editor,
    statusEl: status,
    messageEl: message,
    pathEl,
    metaEl: meta,
    saveButton: save,
    reloadButton: reload,
    previewEl: preview,
    viewerSelect,
    editorStatus,
    health,
    readyActions: [],
    cursorStatus: cursor,
    languageSelect,
    format: WorkbenchModel.parseDocument(''),
    diskContent: '',
    draftBaseVersion: null,
    size: 0,
    modifiedAt: '',
    version: '',
    loading: kind === 'text',
    saving: false,
    dirty: false,
    pathChanging: false,
    error: '',
    message: '',
    tabEl: document.createElement('div'),
    selectEl: document.createElement('button'),
    viewer: initialViewer,
    languageOverride: 'auto',
    previewOnly: kind !== 'text'
  };
  installFileTools(fileTab, toolbar, feedback);
  tabs.set(id, fileTab);
  makeTabChrome(fileTab);
  editor.addEventListener('editor-change', () => {
    if (fileTab.applyingContent) return;
    // Avoid computing a line diff on every keystroke. A restored draft may also
    // differ in formatting, so keep it pending until the user saves or discards it.
    fileTab.dirty =
      fileTab.editor.value !== fileTab.format.text || fileTab.format.source !== fileTab.diskContent;
    fileTab.error = '';
    fileTab.message = fileTab.draftBaseVersion
      ? '草稿基于旧版本，请比较合并后保存或另存为'
      : fileTab.externalContent
        ? '磁盘内容已更新，保存前请先比较并合并'
        : fileTab.dirty
          ? '未保存'
          : '';
    renderFile(fileTab);
    scheduleDraft(fileTab);
    if (fileTab.viewer !== 'text') {
      clearTimeout(fileTab.previewTimer);
      fileTab.previewTimer = window.setTimeout(() => refreshPreview(fileTab), 250);
    }
  });
  editor.addEventListener('keydown', (event) => {
    if (
      appearance.preferences.keymap !== 'emacs' &&
      (event.ctrlKey || event.metaKey) &&
      !event.shiftKey &&
      !event.altKey &&
      event.key.toLowerCase() === 's'
    ) {
      event.preventDefault();
      saveFile(fileTab);
    }
  });
  editor.addEventListener('editor-save', async (event) => {
    if (fileTab.saving || fileTab.loading || fileTab.previewOnly) return;
    if ((!fileTab.dirty || (await saveFile(fileTab))) && event.detail?.close) closeTab(fileTab.id);
  });
  editor.addEventListener('editor-close', () => closeTab(fileTab.id));
  editor.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey) {
        return;
      }
      event.preventDefault();
      setFileFontSize(appearance.fileFontSize + (event.deltaY < 0 ? 1 : -1));
    },
    { passive: false, capture: true }
  );
  preview.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey || fileTab.previewOnly) return;
      event.preventDefault();
      setFileFontSize(appearance.fileFontSize + (event.deltaY < 0 ? 1 : -1));
    },
    { passive: false }
  );
  viewerSelect.addEventListener('change', () => setFileViewer(fileTab, viewerSelect.value));
  languageSelect.addEventListener('change', () => {
    fileTab.languageOverride = languageSelect.value;
    editor.setLanguage(languageSelect.value);
    updateEditorStatus(fileTab);
  });
  editor.addEventListener('editor-status', () => updateEditorStatus(fileTab));
  if (fileTab.previewOnly) {
    pane.classList.add('binary-view');
    editorStatus.hidden = true;
  } else {
    editor.configure(appearance.preferences);
  }
  if (!desktop.restoringLayout) {
    activateTab(id);
    void requestFile(fileTab, true);
  }
  renderFile(fileTab);
  scheduleWorkspaceSave();
  return fileTab;
}

export function showOpenAs(entry: DirectoryEntry) {
  const kind = WorkbenchPreview.kind(entry.path);
  showPicker(
    '打开方式',
    viewerOptions(kind).map((viewer) => ({
      label: viewerLabels[viewer],
      detail: entry.path,
      action: () => openFile(entry.path, viewer)
    }))
  );
}
