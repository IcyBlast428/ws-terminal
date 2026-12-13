import { renderFile, serializedContent } from './document-content.js';
import { previewBytes } from './filesystem-api.js';
import { focusGroup, focusTabAfterLayout } from './layout.js';
import { WorkbenchPreview } from './previews.js';
import { appearance, tabs } from './state.js';
import { focusedGroup } from './tabs.js';
import { effectiveTheme } from './theme.js';
import type { FileTab } from './types.js';
import { formatBytes } from './ui.js';
import { WorkbenchModel } from './workbench-model.js';
import { scheduleWorkspaceSave } from './workspace.js';

export const viewerLabels: Record<FileTab['viewer'], string> = {
  text: '文本编辑器',
  markdown: 'Markdown 预览',
  json: 'JSON 树',
  csv: 'CSV 表格',
  pdf: 'PDF 预览',
  image: '图片预览'
};

export function viewerOptions(kind: ReturnType<typeof WorkbenchPreview.kind>): FileTab['viewer'][] {
  return kind === 'text' ? ['text', 'markdown', 'json', 'csv'] : [kind];
}

export async function refreshPreview(tab: FileTab) {
  if (!tabs.has(tab.id) || tab.deferred || tab.viewer === 'text') return;
  tab.previewController?.abort();
  tab.previewCleanup?.();
  const controller = new AbortController();
  tab.previewController = controller;
  const cleanups: (() => void)[] = [];
  tab.previewCleanup = () => {
    for (const cleanup of cleanups.splice(0)) {
      try {
        cleanup();
      } catch {
        /* Continue releasing the remaining resources. */
      }
    }
  };
  const host = document.createElement('div');
  host.className = 'preview-content';
  tab.previewEl.replaceChildren(host);
  tab.previewEl.hidden = false;
  host.textContent = '正在载入预览';
  try {
    const binary = tab.previewOnly ? await previewBytes(tab.path, controller.signal) : null;
    controller.signal.throwIfAborted();
    if (binary) {
      tab.size = binary.data.byteLength;
      tab.metaEl.textContent = formatBytes(tab.size);
    }
    host.replaceChildren();
    await WorkbenchPreview.render(host, {
      kind: tab.viewer,
      text: tab.previewOnly ? '' : tab.dirty ? serializedContent(tab) : tab.diskContent,
      ...binary,
      path: tab.path,
      theme: effectiveTheme(),
      signal: controller.signal,
      fontSize: appearance.fileFontSize,
      cleanup: (callback) => {
        if (controller.signal.aborted) callback();
        else cleanups.push(callback);
      },
      loadAsset: (path) => previewBytes(path, controller.signal)
    });
    if (tab.previewOnly) {
      tab.error = '';
      focusGroup(focusedGroup());
    }
  } catch (error) {
    if (controller.signal.aborted) return;
    const message = document.createElement('p');
    message.className = 'preview-status error';
    message.textContent = WorkbenchModel.errorText(error);
    host.replaceChildren(message);
  }
}

function isViewer(value: string): value is FileTab['viewer'] {
  return Object.hasOwn(viewerLabels, value);
}

export function setFileViewer(tab: FileTab, value: string) {
  if (!isViewer(value) || ![...tab.viewerSelect.options].some((option) => option.value === value)) return;
  tab.viewer = value;
  tab.viewerSelect.value = value;
  tab.previewEl.hidden = value === 'text';
  if (value === 'text') {
    tab.previewController?.abort();
    tab.previewCleanup?.();
    tab.editor.hidden = tab.loading;
    tab.editor.remeasure();
    focusTabAfterLayout(tab);
  } else if (!tab.loading && (tab.version || tab.previewOnly)) {
    refreshPreview(tab);
  }
  renderFile(tab);
  scheduleWorkspaceSave();
}
