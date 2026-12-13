import { invalidateDirectory } from './directory.js';
import { applyDiskContent, hasFileConflict, renderFile, serializedContent } from './document-content.js';
import { utilityBody } from './dom.js';
import { offerDraft, removeDraft } from './drafts.js';
import { refreshPreview } from './viewer.js';
import { postFile } from './filesystem-api.js';
import { statusOf } from './http.js';
import { closeTab } from './layout.js';
import { beginPathChange, updateOpenPaths } from './open-paths.js';
import { dirname, normalizePath } from './paths.js';
import { authState, groups, documentsState, pendingFsRequests, tabs } from './state.js';
import { activeTabInGroup, focusedTab } from './tabs.js';
import { type FileResponse, type FileTab, type RequestError } from './types.js';
import { choose, formatBytes, inputAction, notifyError, openUtility } from './ui.js';
import { WorkbenchModel } from './workbench-model.js';
import { scheduleWorkspaceSave } from './workspace.js';

export function clearPendingFsRequests() {
  for (const [requestId, request] of pendingFsRequests) {
    if (request.kind === 'read') request.controller.abort();
    clearTimeout(request.timeout);
    pendingFsRequests.delete(requestId);
    if (request.kind === 'mutation') continue;
    const fileTab = tabs.get(request.tabId);
    if (fileTab?.type === 'file') {
      fileTab.loading = false;
      fileTab.saving = false;
      fileTab.error = '文件连接已断开';
      renderFile(fileTab);
    }
  }
}

export async function confirmFileClose(tab: FileTab) {
  tab.closePending = true;
  try {
    if (tab.saving) {
      notifyError(new Error('文件正在保存，请稍后关闭'));
      return;
    }
    const choice = await choose(`${tab.title} · 未保存的修改`, tab.path, [
      { label: '取消', value: 'cancel' },
      { label: '放弃修改', value: 'discard', danger: true },
      { label: '保存并关闭', value: 'save' }
    ]);
    if (!tabs.has(tab.id)) return;
    if (choice === 'save') {
      if (await saveFile(tab)) closeTab(tab.id, true);
    }
    if (choice === 'discard') {
      await removeDraft(tab.path);
      closeTab(tab.id, true);
    }
  } catch (error) {
    notifyError(error);
  } finally {
    tab.closePending = false;
  }
}

export async function requestFile(fileTab: FileTab, discardDirty = false, restoring = false) {
  if (fileTab.saving || fileTab.pathChanging) return;
  fileTab.deferred?.cancel?.();
  fileTab.deferred = undefined;
  if (fileTab.previewOnly) return refreshPreview(fileTab);
  if (!authState.authenticated) {
    fileTab.loading = false;
    fileTab.error = '需要先登录才能读取文件';
    renderFile(fileTab);
    return;
  }
  if (fileTab.dirty && !discardDirty && !window.confirm('重新读取会放弃未保存的修改，确认继续吗？')) {
    return;
  }
  for (const [requestId, request] of pendingFsRequests) {
    if (request.kind === 'read' && request.tabId === fileTab.id) {
      request.controller.abort();
      clearTimeout(request.timeout);
      pendingFsRequests.delete(requestId);
    }
  }
  fileTab.loading = true;
  fileTab.error = '';
  fileTab.message = '';
  renderFile(fileTab);
  const requestId = `fs-${++documentsState.fsRequestCounter}`;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => {
    controller.abort();
    pendingFsRequests.delete(requestId);
    if (tabs.has(fileTab.id)) {
      fileTab.loading = false;
      fileTab.error = '文件读取超时';
      renderFile(fileTab);
    }
  }, 10000);
  const path = fileTab.path;
  pendingFsRequests.set(requestId, { kind: 'read', tabId: fileTab.id, path, timeout, controller });
  const visible = () => activeTabInGroup(groups.get(fileTab.groupId)) === fileTab;
  try {
    const ready = !restoring || visible() ? fileTab.editor.ensureReady() : undefined;
    const [payload] = await Promise.all([readText(path, controller.signal, restoring), ready]);
    if (!pendingFsRequests.has(requestId)) return;
    if (!ready && visible()) await fileTab.editor.ensureReady();
    receiveFile({ ...payload, requestId }, !ready && !visible());
  } catch (error) {
    controller.abort();
    receiveFsError({ requestId, error: WorkbenchModel.errorText(error) });
  }
}

// Only idempotent restoration reads retry a busy server. Writes are never replayed.
async function readText(path: string, signal: AbortSignal, restoring: boolean) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await postFile('read', { path }, signal);
    } catch (error) {
      if (!restoring || statusOf(error) !== 429 || attempt >= 3) throw error;
      await new Promise((resolve) => window.setTimeout(resolve, 150 * 2 ** attempt));
    }
  }
}

export async function saveFile(fileTab: FileTab): Promise<boolean> {
  if (!authState.authenticated || fileTab.loading || fileTab.saving || fileTab.pathChanging || !fileTab.dirty) {
    if (!authState.authenticated)
      notifyError(Object.assign(new Error('未登录，编辑内容已保留'), { status: 401 }));
    return false;
  }
  let content;
  try {
    if (hasFileConflict(fileTab)) throw new Error('磁盘版本已变化，请比较并合并后保存或另存为');
    content = serializedContent(fileTab);
  } catch (error) {
    fileTab.message = fileTab.error = WorkbenchModel.errorText(error);
    renderFile(fileTab);
    return false;
  }
  const size = new TextEncoder().encode(content).length;
  if (size > authState.config.maxFileBytes) {
    fileTab.error = `文件超过 ${formatBytes(authState.config.maxFileBytes)} 的保存限制`;
    fileTab.message = fileTab.error;
    renderFile(fileTab);
    return false;
  }
  fileTab.saving = true;
  fileTab.error = '';
  fileTab.message = '';
  renderFile(fileTab);
  const requestId = `fs-${++documentsState.fsRequestCounter}`;
  const timeout = window.setTimeout(() => {
    pendingFsRequests.delete(requestId);
    if (tabs.has(fileTab.id)) {
      fileTab.saving = false;
      fileTab.error = '文件保存超时';
      fileTab.message = fileTab.error;
      renderFile(fileTab);
    }
  }, 12000);
  const path = fileTab.path;
  const version = fileTab.version;
  pendingFsRequests.set(requestId, {
    kind: 'write',
    tabId: fileTab.id,
    path,
    content,
    text: fileTab.editor.value,
    timeout
  });
  return postFile(
    'write',
    { path: fileTab.path, content, expectedVersion: fileTab.version },
    AbortSignal.timeout(12000)
  )
    .then(async (payload) => {
      if (!receiveSavedFile({ ...payload, requestId })) return false;
      await removeDraft(fileTab.path).catch(notifyError);
      return !fileTab.dirty;
    })
    .catch(async (error) => {
      if (!pendingFsRequests.has(requestId)) return false;
      receiveFsError({ requestId, error: WorkbenchModel.errorText(error) });
      if (statusOf(error) === 409 && tabs.has(fileTab.id)) {
        const disk = await postFile('read', { path }).catch(() => null);
        if (
          disk &&
          tabs.has(fileTab.id) &&
          fileTab.path === path &&
          fileTab.version === version &&
          fileTab.dirty &&
          !fileTab.saving &&
          !fileTab.loading
        ) {
          fileTab.externalContent = disk;
          renderFile(fileTab);
        }
      }
      return false;
    });
}

function receiveFile(message: FileResponse, deferred: boolean) {
  const pending = pendingFsRequests.get(message.requestId);
  if (!pending || pending.kind !== 'read') {
    return;
  }
  const fileTab = tabs.get(pending.tabId);
  if (
    fileTab?.type !== 'file' ||
    pending.path !== fileTab.path ||
    message.path !== pending.path ||
    typeof message.content !== 'string' ||
    !message.version
  ) {
    receiveFsError({ requestId: message.requestId, error: '未能确认文件读取结果，请重新读取' });
    return;
  }
  clearTimeout(pending.timeout);
  pendingFsRequests.delete(message.requestId);
  fileTab.loading = false;
  fileTab.error = '';
  fileTab.message = '';
  applyDiskContent(fileTab, message.content);
  fileTab.dirty = false;
  fileTab.size = Number(message.size) || 0;
  fileTab.modifiedAt = typeof message.modifiedAt === 'string' ? message.modifiedAt : '';
  fileTab.version = typeof message.version === 'string' ? message.version : '';
  fileTab.externalContent = null;
  if (deferred) {
    fileTab.deferred = {
      reveal: () => {
        fileTab.deferred = undefined;
        fileTab.loading = true;
        renderFile(fileTab);
        fileTab.editor
          .ensureReady()
          .then(() => {
            if (!tabs.has(fileTab.id)) return;
            fileTab.loading = false;
            finishLoading(fileTab);
          })
          .catch((error) => {
            if (!tabs.has(fileTab.id)) return;
            fileTab.loading = false;
            fileTab.version = '';
            fileTab.error = WorkbenchModel.errorText(error);
            renderFile(fileTab);
          });
      }
    };
    renderFile(fileTab);
    return;
  }
  finishLoading(fileTab);
}

function finishLoading(fileTab: FileTab) {
  renderFile(fileTab);
  const position = fileTab.resumePosition;
  fileTab.resumePosition = undefined;
  if (position && position.version === fileTab.version && fileTab.viewer === 'text')
    fileTab.editor.restoreViewState(position);
  offerDraft(fileTab);
  if (fileTab.viewer !== 'text') void refreshPreview(fileTab);
}

function receiveSavedFile(message: FileResponse): boolean {
  const pending = pendingFsRequests.get(message.requestId);
  if (!pending || pending.kind !== 'write') return false;
  const fileTab = tabs.get(pending.tabId);
  if (
    fileTab?.type !== 'file' ||
    pending.path !== fileTab.path ||
    fileTab.editor.value !== pending.text ||
    !WorkbenchModel.matchesWriteResult(message, pending.path, pending.content)
  ) {
    receiveFsError({
      requestId: message.requestId,
      error: '未能确认保存结果，已保留本地修改，请与磁盘内容比较'
    });
    return false;
  }
  clearTimeout(pending.timeout);
  pendingFsRequests.delete(message.requestId);
  fileTab.saving = false;
  fileTab.error = '';
  fileTab.message = '已保存';
  applyDiskContent(fileTab, message.content);
  fileTab.dirty = false;
  fileTab.size = Number(message.size) || 0;
  fileTab.modifiedAt = typeof message.modifiedAt === 'string' ? message.modifiedAt : '';
  fileTab.version = typeof message.version === 'string' ? message.version : '';
  fileTab.externalContent = null;
  fileTab.draftNotice?.remove();
  renderFile(fileTab);
  invalidateDirectory(dirname(fileTab.path));
  if (fileTab.viewer !== 'text') refreshPreview(fileTab);
  return true;
}

function receiveFsError(message: RequestError) {
  const pending = pendingFsRequests.get(message.requestId);
  if (!pending || pending.kind === 'mutation') return;
  clearTimeout(pending.timeout);
  pendingFsRequests.delete(message.requestId);
  const error = typeof message.error === 'string' ? message.error : '文件操作失败';
  const fileTab = tabs.get(pending.tabId);
  if (!fileTab || fileTab.type !== 'file') {
    return;
  }
  fileTab.loading = false;
  fileTab.saving = false;
  fileTab.error = error;
  fileTab.message = error;
  renderFile(fileTab);
}

export function saveFileAs(tab = focusedTab()) {
  if (
    !authState.authenticated ||
    tab?.type !== 'file' ||
    tab.loading ||
    tab.saving ||
    tab.pathChanging ||
    !tab.version
  )
    return;
  inputAction('另存为', '新文件的完整路径', tab.path, async (value) => {
    const target = normalizePath(value);
    if (!target || target === '/' || target === tab.path) throw new Error('请输入不同的绝对文件路径');
    if (
      [...tabs.values()].some((other) => other.type === 'file' && other.id !== tab.id && other.path === target)
    )
      throw new Error('目标文件已在其他标签中打开');
    if (!tabs.has(tab.id)) throw new Error('原文件标签已关闭');
    if (tab.saving || tab.loading || tab.pathChanging) throw new Error('文件正在变化，请稍后重试');
    const original = tab.path;
    const content = serializedContent(tab);
    const finish = beginPathChange([target]);
    if (!finish) throw new Error('目标文件正在变化，请稍后重试');
    tab.saving = true;
    renderFile(tab);
    try {
      const result = await postFile('save-as', { path: target, content }, AbortSignal.timeout(12000));
      if (!tabs.has(tab.id)) return;
      if (!WorkbenchModel.matchesWriteResult(result, target, content) || serializedContent(tab) !== content)
        throw new Error('未能确认另存结果，已保留原标签和本地修改，请检查目标文件');
      updateOpenPaths(original, target, false);
      applyDiskContent(tab, result.content);
      tab.version = result.version;
      tab.size = result.size;
      tab.modifiedAt = result.modifiedAt;
      tab.dirty = false;
      tab.externalContent = null;
      tab.error = '';
      tab.message = '已另存为';
      tab.draftNotice?.remove();
      clearTimeout(tab.draftTimer);
      await removeDraft(original).catch(notifyError);
      invalidateDirectory(dirname(target));
      scheduleWorkspaceSave();
    } finally {
      finish();
      tab.saving = false;
      if (tabs.has(tab.id)) renderFile(tab);
    }
  });
}

export async function saveAllFiles() {
  if (!authState.authenticated) return;
  const files = [...tabs.values()].filter((tab): tab is FileTab => tab.type === 'file' && tab.dirty);
  if (!files.length) return;
  openUtility('保存全部');
  const host = document.createElement('div');
  utilityBody.append(host);
  for (const tab of files) {
    const row = document.createElement('div');
    row.className = 'operation-result';
    row.textContent = `${tab.path} · 保存中`;
    host.append(row);
    const ok = tabs.has(tab.id) && !tab.loading && !tab.saving && (await saveFile(tab));
    row.classList.add(ok ? 'success' : 'error');
    row.textContent = `${tab.path} · ${ok ? '已保存' : tab.error || '未保存，内容已保留'}`;
  }
}
