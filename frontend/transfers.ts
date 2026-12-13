import { statusOf } from './http.js';
import { invalidateDirectory } from './directory.js';
import { transferStatus, uploadInput, utilityActions, utilityBody, utilityDialog } from './dom.js';
import { queryFile, downloadUrl, upload } from './filesystem-api.js';
import { basename, normalizePath, validateEntryName } from './paths.js';
import { authState, explorer } from './state.js';
import { actionButton, formatBytes, iconButton, openUtility } from './ui.js';
import { WorkbenchModel } from './workbench-model.js';

export async function showProperties(value: string) {
  const info = await queryFile('stat', { path: value });
  openUtility(`${value} · 属性`);
  const list = document.createElement('dl');
  list.className = 'properties-list';
  for (const [label, detail] of [
    ['路径', info.path],
    ['类型', info.type],
    ['大小', info.type === 'directory' ? '未计算目录总大小' : formatBytes(info.size)],
    ['权限', info.mode],
    ['所有者 UID / GID', `${info.uid} / ${info.gid}`],
    ['修改时间', new Date(info.modifiedAt).toLocaleString()],
    ['链接目标', info.linkTarget]
  ]) {
    if (detail === null) continue;
    const term = document.createElement('dt');
    term.textContent = label;
    const text = document.createElement('dd');
    text.textContent = detail;
    list.append(term, text);
  }
  utilityBody.append(list);
}

export async function calculateSize(value: string) {
  const controller = new AbortController();
  openUtility(`${value} · 目录大小`);
  utilityBody.textContent = '正在计算';
  utilityActions.append(
    actionButton('取消', () => {
      controller.abort();
      utilityDialog.close();
    })
  );
  const onClose = () => controller.abort();
  utilityDialog.addEventListener('close', onClose, { once: true });
  try {
    const result = await queryFile('size', { path: value }, controller.signal);
    utilityBody.textContent = `${formatBytes(result.size)}${result.partial ? '（部分结果）' : ''} · ${result.entries} 个条目${result.skipped ? ' · 跳过 ' + result.skipped + ' 个条目' : ''}`;
    utilityActions.replaceChildren(actionButton('关闭', () => utilityDialog.close()));
  } finally {
    utilityDialog.removeEventListener('close', onClose);
  }
}

export function downloadFile(value: string) {
  const link = document.createElement('a');
  link.href = downloadUrl(value);
  link.download = basename(value);
  document.body.append(link);
  link.click();
  link.remove();
}

function uploadOne(file: File, destination: string, overwrite = false, expectedFingerprint = '') {
  transferStatus.hidden = false;
  const progressText = document.createElement('span');
  const transfer = upload(file, destination, overwrite, expectedFingerprint, (event) => {
    progressText.textContent = `${file.name} · ${event.lengthComputable ? Math.round((event.loaded / event.total) * 100) + '%' : formatBytes(event.loaded)}`;
  });
  const cancel = iconButton('close', '取消上传', transfer.cancel);
  progressText.textContent = `${file.name} · 0%`;
  transferStatus.replaceChildren(progressText, cancel);
  return transfer.complete;
}

export async function uploadFiles(files: File[]) {
  const directory = explorer.currentCwd;
  for (const file of files) {
    if (file.size > authState.config.maxTransferBytes) {
      transferStatus.hidden = false;
      transferStatus.textContent = `${file.name} 超过 ${formatBytes(authState.config.maxTransferBytes)} 限制`;
      continue;
    }
    let name = file.name;
    let destination = normalizePath(`${directory}/${name}`);
    try {
      await uploadOne(file, destination);
    } catch (error) {
      if (statusOf(error) !== 409) {
        showTransferError(file, error);
        continue;
      }
      const choice = await uploadConflict(file, destination);
      if (!choice) continue;
      try {
        if (choice === 'overwrite') {
          const metadata = await queryFile('stat', { path: destination });
          await uploadOne(file, destination, true, metadata.fingerprint);
        } else {
          name = choice;
          destination = normalizePath(`${directory}/${name}`);
          await uploadOne(file, destination);
        }
      } catch (retryError) {
        showTransferError(file, retryError);
        continue;
      }
    }
    transferStatus.textContent = `${name} · 上传完成`;
    invalidateDirectory(directory);
  }
  uploadInput.value = '';
}

function uploadConflict(file: File, destination: string) {
  return new Promise<string | null>((resolve) => {
    openUtility(`${destination} · 文件已存在`);
    const input = document.createElement('input');
    input.value = file.name;
    input.setAttribute('aria-label', '上传文件新名称');
    utilityBody.append(input);
    let finished = false;
    const finish = (choice: string | null) => {
      if (finished) return;
      finished = true;
      utilityDialog.close();
      resolve(choice);
    };
    utilityActions.append(
      actionButton('跳过', () => finish(null)),
      actionButton('改名上传', () => {
        const error = validateEntryName(input.value.trim());
        if (error) throw new Error(error);
        finish(input.value.trim());
      }),
      actionButton('覆盖', () => finish('overwrite'), 'danger-button')
    );
    utilityDialog.addEventListener('close', () => finish(null), { once: true });
  });
}

function showTransferError(file: File, error: unknown) {
  const text = document.createElement('span');
  text.textContent = `${file.name} · ${WorkbenchModel.errorText(error)}`;
  transferStatus.replaceChildren(
    text,
    actionButton('重试上传', () => uploadFiles([file]))
  );
}
