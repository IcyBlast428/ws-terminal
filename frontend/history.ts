import { statusOf } from './http.js';
import { invalidateDirectory } from './directory.js';
import { applyDiskContent, hasFileConflict, renderFile, serializedContent } from './document-content.js';
import { requestFile, saveFile } from './documents.js';
import { utilityActions, utilityBody, utilityDialog } from './dom.js';
import { removeDraft, scheduleDraft } from './drafts.js';
import { WorkbenchEditor, type EditorHost } from './editor.js';
import { refreshPreview } from './viewer.js';
import { backupDownloadUrl, postFile, queryFile } from './filesystem-api.js';
import { basename, dirname } from './paths.js';
import { authState, desktop, documentsState, tabs } from './state.js';
import { type FileTab } from './types.js';
import { actionButton, formatBytes, notifyError, openUtility } from './ui.js';
import { WorkbenchModel } from './workbench-model.js';

export async function showMerge(tab: FileTab) {
  if (tab.loading || tab.saving || tab.pathChanging) return;
  const path = tab.path;
  const version = tab.version;
  const disk = await postFile('read', { path: tab.path });
  const stillCurrent = () =>
    tabs.has(tab.id) &&
    !tab.loading &&
    !tab.saving &&
    !tab.pathChanging &&
    path === tab.path &&
    version === tab.version;
  if (!stillCurrent()) return;
  const localAtOpen = tab.editor.value;
  openUtility(`${tab.path} · 比较与合并`);
  const grid = document.createElement('div');
  grid.className = 'merge-workspace';
  const views: EditorHost[] = [];
  for (const [label, content, readonly] of [
    ['磁盘内容（只读）', WorkbenchModel.parseDocument(disk.content).text, true],
    ['合并结果', localAtOpen, false]
  ] as const) {
    const column = document.createElement('section');
    const title = document.createElement('h3');
    title.textContent = label;
    const view = WorkbenchEditor.create(tab.path, label);
    view.value = content;
    view.disabled = readonly;
    column.append(title, view);
    grid.append(column);
    views.push(view);
  }
  utilityBody.append(grid);
  desktop.utilityCleanup = () => views.forEach((view) => view.destroy());
  try {
    await Promise.all(views.map((view) => view.ensureReady()));
  } catch (error) {
    if (utilityBody.contains(grid)) utilityDialog.close();
    throw error;
  }
  if (!utilityDialog.open || !utilityBody.contains(grid)) return;
  utilityActions.append(
    actionButton('取消', () => utilityDialog.close()),
    actionButton(
      '采用合并结果',
      () => {
        if (!stillCurrent() || tab.editor.value !== localAtOpen)
          throw new Error('编辑内容已变化，请重新打开合并窗口');
        const merged = views[1].value;
        applyDiskContent(tab, disk.content);
        tab.version = disk.version;
        tab.size = disk.size;
        tab.modifiedAt = disk.modifiedAt;
        tab.editor.value = merged;
        tab.externalContent = null;
        tab.error = '';
        tab.dirty = merged !== tab.format.text;
        tab.message = tab.dirty ? '已采用合并结果，尚未保存' : '已采用磁盘版本';
        utilityDialog.close();
        renderFile(tab);
        scheduleDraft(tab);
        if (tab.viewer !== 'text') refreshPreview(tab);
      },
      'primary-button'
    )
  );
  requestAnimationFrame(() => views.forEach((view) => view.remeasure()));
}

function drawDiff(before: string, after: string) {
  const output = document.createElement('pre');
  output.className = 'diff-output';
  const changes = WorkbenchEditor.diffLines(before, after, { timeout: 1000, maxEditLength: 4000 });
  if (!changes) {
    output.textContent = '差异较大，请缩小修改范围后重试。';
  } else
    for (const part of changes) {
      const line = document.createElement('span');
      line.className = part.added ? 'diff-added' : part.removed ? 'diff-removed' : 'diff-same';
      const prefix = part.added ? '+ ' : part.removed ? '- ' : '  ';
      line.textContent = part.value
        .split('\n')
        .map((value, index, items) => (index === items.length - 1 && value === '' ? '' : prefix + value))
        .join('\n');
      output.append(line);
    }
  utilityBody.append(output);
}

export function showFileDiff(fileTab: FileTab) {
  if (fileTab.loading || !fileTab.version) return;
  let content;
  try {
    content = serializedContent(fileTab);
  } catch (error) {
    notifyError(error);
    return;
  }
  openUtility(`${fileTab.path} · ${fileTab.externalContent ? '磁盘与编辑内容' : '修改对比'}`);
  drawDiff(fileTab.externalContent?.content ?? fileTab.diskContent ?? '', content);
  utilityActions.append(actionButton('返回编辑', () => utilityDialog.close()));
  if (fileTab.dirty && !hasFileConflict(fileTab))
    utilityActions.append(
      actionButton(
        '保存',
        () => {
          utilityDialog.close();
          saveFile(fileTab);
        },
        'primary-button'
      )
    );
  if (fileTab.externalContent)
    utilityActions.append(
      actionButton('重新读取磁盘文件', () => {
        utilityDialog.close();
        requestFile(fileTab);
      })
    );
  if (fileTab.externalContent) utilityActions.append(actionButton('比较并合并', () => showMerge(fileTab)));
}

export async function showHistory(target: FileTab | string) {
  const path = typeof target === 'string' ? target : target.path;
  const fileTab = typeof target === 'string' ? undefined : target;
  if (fileTab && (fileTab.loading || fileTab.saving || fileTab.pathChanging || !fileTab.version)) return;
  const result = await queryFile('history', { path });
  if (fileTab && (!tabs.has(fileTab.id) || fileTab.path !== path)) return;
  openUtility(`${path} · 历史版本`);
  if (!result.items.length) {
    const empty = document.createElement('p');
    empty.textContent = '暂无历史版本';
    utilityBody.append(empty);
  }
  for (const item of result.items) {
    const row = document.createElement('div');
    row.className = 'utility-row';
    const label = document.createElement('span');
    label.textContent = `${new Date(item.createdAt).toLocaleString()} · ${formatBytes(item.size)}`;
    if (item.text === false) label.textContent += ' · 仅可下载';
    const download = actionButton('下载备份', () => {
      const link = document.createElement('a');
      link.href = backupDownloadUrl(path, item.id);
      link.download = basename(path);
      document.body.append(link);
      link.click();
      link.remove();
    });
    row.append(label, download);
    utilityBody.append(row);
    if (!fileTab || item.text === false) continue;
    row.append(
      actionButton('对比', async () => {
        const snapshot = await queryFile('backup', { path, id: item.id });
        if (!tabs.has(fileTab.id) || fileTab.path !== path)
          throw new Error('文件路径已变化，请重新打开历史版本');
        openUtility(`${fileTab.path} · 历史与当前内容`);
        drawDiff(snapshot.content, serializedContent(fileTab));
        utilityActions.append(actionButton('历史列表', () => showHistory(fileTab)));
      }),
      actionButton('恢复', async () => {
        if (
          !tabs.has(fileTab.id) ||
          fileTab.loading ||
          fileTab.saving ||
          fileTab.pathChanging ||
          item.path !== fileTab.path
        )
          throw new Error('文件状态已变化，请重新打开历史版本');
        if (
          !window.confirm(`恢复 ${fileTab.path} 到这个版本？${fileTab.dirty ? '未保存的编辑将被放弃。' : ''}`)
        )
          return;
        fileTab.saving = true;
        renderFile(fileTab);
        try {
          const restored = await postFile(
            'restore',
            { path: fileTab.path, id: item.id, expectedVersion: fileTab.version },
            AbortSignal.timeout(12000)
          );
          if (!tabs.has(fileTab.id)) return;
          if (
            restored.path !== fileTab.path ||
            typeof restored.content !== 'string' ||
            !restored.version ||
            restored.size !== item.size
          )
            throw new Error('未能确认恢复结果，请与磁盘内容比较');
          applyDiskContent(fileTab, restored.content);
          fileTab.version = restored.version;
          fileTab.modifiedAt = restored.modifiedAt;
          fileTab.size = restored.size;
          fileTab.dirty = false;
          fileTab.error = '';
          fileTab.externalContent = null;
          fileTab.message = '已恢复历史版本';
          await removeDraft(fileTab.path).catch(notifyError);
          fileTab.draftNotice?.remove();
          invalidateDirectory(dirname(fileTab.path));
          utilityDialog.close();
          if (fileTab.viewer !== 'text') refreshPreview(fileTab);
        } finally {
          fileTab.saving = false;
          if (tabs.has(fileTab.id)) renderFile(fileTab);
        }
      })
    );
  }
}

export async function checkExternalFiles() {
  if (!authState.authenticated || document.hidden || documentsState.externalCheckActive) return;
  documentsState.externalCheckActive = true;
  try {
    const files = [...tabs.values()].filter(
      (tab): tab is FileTab => tab.type === 'file' && !tab.loading && !tab.saving && Boolean(tab.version)
    );
    for (const fileTab of files) {
      const { path, version } = fileTab;
      const stillCurrent = () =>
        tabs.has(fileTab.id) &&
        fileTab.path === path &&
        fileTab.version === version &&
        !fileTab.saving &&
        !fileTab.loading &&
        !fileTab.pathChanging;
      if (!stillCurrent()) continue;
      try {
        const metadata = await queryFile('stat', { path: fileTab.path });
        if (!stillCurrent()) continue;
        if (metadata.size === fileTab.size && metadata.modifiedAt === fileTab.modifiedAt) continue;
        const disk = await postFile('read', { path: fileTab.path });
        if (!stillCurrent() || disk.path !== path) continue;
        if (disk.version === fileTab.version) {
          fileTab.modifiedAt = disk.modifiedAt;
          if (fileTab.externalContent && !fileTab.draftBaseVersion) {
            fileTab.externalContent = null;
            fileTab.error = '';
            fileTab.message = fileTab.dirty ? '未保存' : '';
            renderFile(fileTab);
          }
          continue;
        }
        if (!fileTab.dirty) {
          applyDiskContent(fileTab, disk.content);
          fileTab.version = disk.version;
          fileTab.size = disk.size;
          fileTab.modifiedAt = disk.modifiedAt;
          fileTab.message = '已更新磁盘内容';
          fileTab.error = '';
          fileTab.externalContent = null;
          if (fileTab.viewer !== 'text') refreshPreview(fileTab);
        } else {
          fileTab.externalContent = disk;
          fileTab.message = '磁盘内容已更新，有未保存的修改';
        }
        renderFile(fileTab);
      } catch (error) {
        if (statusOf(error) === 404 && stillCurrent()) {
          fileTab.message = '文件已从磁盘删除';
          renderFile(fileTab);
        }
      }
    }
  } finally {
    documentsState.externalCheckActive = false;
  }
}
