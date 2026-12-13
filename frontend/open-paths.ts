import { refreshSidebar } from './sidebar.js';
import { renderFile } from './document-content.js';
import { flushDraft, removeDraft } from './drafts.js';
import { basename, containsPath } from './paths.js';
import { authState, changingPaths, documentsState, recentFiles, tabs } from './state.js';
import type { FileTab } from './types.js';
import { notifyError } from './ui.js';
import { refreshPreview } from './viewer.js';

export function beginPathChange(paths: string[]) {
  const affected = [...tabs.values()].filter(
    (tab): tab is FileTab => tab.type === 'file' && paths.some((path) => containsPath(path, tab.path))
  );
  if (
    affected.some((tab) => tab.loading || tab.saving || tab.pathChanging) ||
    paths.some((path) =>
      [...changingPaths].some((other) => containsPath(path, other) || containsPath(other, path))
    )
  )
    return null;
  for (const path of paths) changingPaths.add(path);
  for (const tab of affected) {
    tab.pathChanging = true;
    renderFile(tab);
  }
  return () => {
    for (const path of paths) changingPaths.delete(path);
    for (const tab of affected) {
      tab.pathChanging = false;
      if (tabs.has(tab.id)) renderFile(tab);
    }
  };
}

export function updateOpenPaths(oldPath: string, newPath: string, moveDraft = true) {
  for (const tab of tabs.values()) {
    if (tab.type !== 'file' || !containsPath(oldPath, tab.path)) {
      continue;
    }
    const previous = tab.path;
    clearTimeout(tab.draftTimer);
    tab.path = `${newPath}${tab.path.slice(oldPath.length)}`;
    tab.title = basename(tab.path);
    tab.pathEl.textContent = tab.path;
    tab.pathEl.title = tab.path;
    tab.selectEl.textContent = tab.title;
    tab.selectEl.title = tab.path;
    tab.editor.setPath?.(tab.path);
    if (tab.viewer !== 'text') refreshPreview(tab);
    const close = tab.tabEl.querySelector<HTMLButtonElement>('.tab-close')!;
    close.title = `关闭 ${tab.title}`;
    close.setAttribute('aria-label', close.title);
    if (moveDraft && documentsState.draftsEnabled && authState.authenticated && tab.dirty && tab.version) {
      flushDraft(tab)
        .then(() => removeDraft(previous))
        .catch(notifyError);
    }
  }
  if (moveDraft) {
    for (const [index, path] of recentFiles.entries()) {
      if (containsPath(oldPath, path)) recentFiles[index] = newPath + path.slice(oldPath.length);
    }
  }
  refreshSidebar();
}
