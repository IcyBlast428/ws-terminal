import { statusOf } from './http.js';
import { type Draft } from '../shared/filesystem.js';
import { applyEditorContent, renderFile, serializedContent } from './document-content.js';
import { utilityActions, utilityBody, utilityDialog } from './dom.js';
import { refreshPreview } from './viewer.js';
import { listDrafts, putDraft, deleteDrafts } from './filesystem-api.js';
import { authState, documentsState, draftOperations, draftRevisions, tabs } from './state.js';
import { type FileTab } from './types.js';
import { actionButton, choose, notifyError, openUtility } from './ui.js';
import { WorkbenchModel } from './workbench-model.js';

export async function initializeDrafts() {
  try {
    documentsState.draftsEnabled = localStorage.getItem('ws-terminal-drafts-enabled') === '1';
    documentsState.draftVault = localStorage.getItem('ws-terminal-draft-vault') || '';
    if (!/^[a-f0-9]{64}$/.test(documentsState.draftVault)) {
      documentsState.draftVault = [...crypto.getRandomValues(new Uint8Array(32))]
        .map((value) => value.toString(16).padStart(2, '0'))
        .join('');
      localStorage.setItem('ws-terminal-draft-vault', documentsState.draftVault);
    }
  } catch {
    documentsState.draftsEnabled = false;
  }
  if (documentsState.draftsEnabled) await refreshDrafts();
}

function refreshDrafts() {
  if (!documentsState.draftVault) return Promise.resolve();
  if (!documentsState.draftRefreshPromise)
    documentsState.draftRefreshPromise = listDrafts(documentsState.draftVault)
      .then((result) => {
        documentsState.draftCache = new Map(result.items.map((item) => [item.path, item]));
      })
      .finally(() => {
        documentsState.draftRefreshPromise = null;
      });
  return documentsState.draftRefreshPromise;
}

export function scheduleDraft(tab: FileTab) {
  clearTimeout(tab.draftTimer);
  if (!documentsState.draftsEnabled || !authState.authenticated || !tab.version || !tab.dirty) return;
  tab.draftTimer = window.setTimeout(
    () =>
      flushDraft(tab).catch((error) => {
        tab.message = '草稿未备份：' + WorkbenchModel.errorText(error);
        renderFile(tab);
      }),
    350
  );
}

async function queueDraft<T>(path: string, operation: () => Promise<T>) {
  const previous = draftOperations.get(path) || Promise.resolve();
  const pending = previous.catch(() => {}).then(operation);
  draftOperations.set(path, pending);
  try {
    return await pending;
  } finally {
    if (draftOperations.get(path) === pending) draftOperations.delete(path);
  }
}

export async function flushDraft(tab: FileTab) {
  clearTimeout(tab.draftTimer);
  if (!documentsState.draftsEnabled || !authState.authenticated || !tab.dirty || !tab.version) return;
  const payload: Pick<Draft, 'path' | 'content' | 'baseVersion'> = {
    path: tab.path,
    content: serializedContent(tab),
    baseVersion: tab.draftBaseVersion || tab.version
  };
  const result = await queueDraft(payload.path, async () => {
    const cached = documentsState.draftCache.get(payload.path);
    const expectedRevision = draftRevisions.get(payload.path) || null;
    // A visibility change during reload can otherwise rotate a revision the next page just loaded.
    if (
      expectedRevision &&
      cached?.revision === expectedRevision &&
      cached.content === payload.content &&
      cached.baseVersion === payload.baseVersion &&
      Date.parse(cached.expiresAt) > Date.now() + 30000
    )
      return cached;
    const saved = await putDraft(documentsState.draftVault, { ...payload, expectedRevision });
    draftRevisions.set(payload.path, saved.revision);
    documentsState.draftCache.set(payload.path, { ...payload, ...saved });
    return saved;
  });
  if (
    tabs.has(tab.id) &&
    tab.path === payload.path &&
    tab.dirty &&
    !tab.draftBaseVersion &&
    serializedContent(tab) === payload.content
  ) {
    tab.message = `未保存 · 加密草稿已备份至 ${new Date(result.expiresAt).toLocaleTimeString()}`;
    renderFile(tab);
  }
}

export async function removeDraft(value: string, selectedRevision?: string) {
  const tab = [...tabs.values()].find((tab): tab is FileTab => tab.type === 'file' && tab.path === value);
  if (tab) clearTimeout(tab.draftTimer);
  if (!documentsState.draftVault) return;
  return queueDraft(value, async () => {
    const revision = selectedRevision || draftRevisions.get(value);
    if (!revision) return;
    try {
      await deleteDrafts(documentsState.draftVault, { path: value, revision });
    } catch (error) {
      if (statusOf(error) !== 409 || selectedRevision) throw error;
      // Another page now owns this draft. Its edits must survive this page's save.
    }
    draftRevisions.delete(value);
    documentsState.draftCache.delete(value);
  });
}

function clearDraftTimers() {
  for (const tab of tabs.values()) {
    if (tab.type === 'file') clearTimeout(tab.draftTimer);
  }
}

export async function showDrafts(openFile: (path: string) => FileTab | undefined): Promise<void> {
  await refreshDrafts();
  openUtility('短期草稿');
  const label = document.createElement('label');
  const toggle = document.createElement('input');
  toggle.type = 'checkbox';
  toggle.checked = documentsState.draftsEnabled;
  label.className = 'draft-setting';
  label.append(toggle, document.createTextNode('加密草稿自动备份'));
  utilityBody.append(label);
  const expiry = document.createElement('p');
  expiry.textContent = `服务器保留 ${Math.round((authState.config.draftTtlSeconds || 3600) / 60)} 分钟 · 浏览器不保存正文`;
  utilityBody.append(expiry);
  toggle.addEventListener('change', async () => {
    documentsState.draftsEnabled = toggle.checked;
    try {
      localStorage.setItem('ws-terminal-drafts-enabled', documentsState.draftsEnabled ? '1' : '0');
      if (documentsState.draftsEnabled) {
        for (const tab of tabs.values()) if (tab.type === 'file') scheduleDraft(tab);
      } else clearDraftTimers();
    } catch (error) {
      notifyError(error);
    }
  });
  for (const item of documentsState.draftCache.values()) {
    const row = document.createElement('div');
    row.className = 'utility-row';
    const text = document.createElement('span');
    text.textContent = `${item.path} · ${new Date(item.expiresAt).toLocaleTimeString()} 到期`;
    row.append(
      text,
      actionButton('打开恢复', () => {
        utilityDialog.close();
        const tab = openFile(item.path);
        if (tab) offerDraft(tab);
      }),
      actionButton('删除草稿', async () => {
        await removeDraft(item.path, item.revision);
        await showDrafts(openFile);
      })
    );
    utilityBody.append(row);
  }
  if (!documentsState.draftCache.size) {
    const empty = document.createElement('p');
    empty.textContent = '暂无草稿';
    utilityBody.append(empty);
  }
  utilityActions.append(
    actionButton('清空草稿', async () => {
      if (
        await choose('清空草稿', '仅删除当前浏览器的草稿，不修改原文件。', [
          { label: '取消', value: false },
          { label: '清空', value: true, danger: true }
        ])
      ) {
        clearDraftTimers();
        await Promise.allSettled(draftOperations.values());
        await deleteDrafts(documentsState.draftVault);
        draftRevisions.clear();
        documentsState.draftCache.clear();
        await showDrafts(openFile);
      }
    })
  );
}

export function offerDraft(tab: FileTab) {
  const draft = documentsState.draftCache.get(tab.path);
  tab.draftNotice?.remove();
  tab.draftNotice = null;
  if (!draft || tab.loading || !tab.version || draft.content === tab.diskContent) return;
  const notice = document.createElement('div');
  notice.className = 'draft-notice';
  const text = document.createElement('span');
  text.textContent = `发现短期草稿 · ${new Date(draft.updatedAt).toLocaleString()}`;
  notice.append(
    text,
    actionButton('恢复草稿', async () => {
      if (
        tab.dirty &&
        !(await choose('恢复草稿', '当前编辑会被草稿替换，磁盘文件不变。', [
          { label: '取消', value: false },
          { label: '恢复', value: true }
        ]))
      )
        return;
      if (tab.loading || tab.saving || tab.pathChanging || tab.path !== draft.path)
        throw new Error('文件正在变化，请稍后重新打开草稿');
      draftRevisions.set(tab.path, draft.revision);
      const disk = { content: tab.diskContent, version: tab.version };
      clearTimeout(tab.draftTimer);
      applyEditorContent(tab, draft.content);
      tab.dirty = serializedContent(tab) !== disk.content;
      tab.error = '';
      tab.message = '草稿已恢复，尚未保存';
      tab.draftBaseVersion = draft.baseVersion !== disk.version ? draft.baseVersion : null;
      if (tab.draftBaseVersion) {
        tab.externalContent ||= disk;
        tab.message = '草稿基于旧版本，请比较合并后保存或另存为';
      }
      notice.remove();
      renderFile(tab);
      if (tab.viewer !== 'text') refreshPreview(tab);
    }),
    actionButton('删除草稿', async () => {
      await removeDraft(tab.path, draft.revision);
      notice.remove();
    })
  );
  tab.pane.append(notice);
  tab.draftNotice = notice;
}
