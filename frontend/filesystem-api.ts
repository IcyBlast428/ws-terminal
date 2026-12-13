import type { DraftWrite, FileApiResults, FileBodies, FileQueries } from '../shared/filesystem.js';
import { request, requestError, requestJson } from './http.js';

const json = { 'Content-Type': 'application/json' };
const root = '/api/filesystem/';

export function queryFile<K extends keyof FileQueries>(
  operation: K,
  query: FileQueries[K],
  signal?: AbortSignal
) {
  return requestJson<FileApiResults[K]>(root + operation + '?' + new URLSearchParams(query), { signal });
}

export function postFile<K extends keyof FileBodies>(operation: K, body: FileBodies[K], signal?: AbortSignal) {
  return requestJson<FileApiResults[K]>(root + operation, {
    method: 'POST',
    headers: json,
    body: JSON.stringify(body),
    signal
  });
}

export function listDrafts(vault: string) {
  return requestJson<FileApiResults['draft-list']>('/api/drafts', { headers: { 'X-Draft-Vault': vault } });
}

export function putDraft(vault: string, draft: DraftWrite) {
  return requestJson<FileApiResults['draft-put']>('/api/drafts', {
    method: 'PUT',
    headers: { ...json, 'X-Draft-Vault': vault },
    body: JSON.stringify(draft),
    keepalive: new TextEncoder().encode(draft.content).length < 24000
  });
}

export function deleteDrafts(vault: string, target?: { path: string; revision: string }) {
  const url = target ? '/api/drafts?' + new URLSearchParams({ path: target.path }) : '/api/drafts';
  const headers: Record<string, string> = { 'X-Draft-Vault': vault };
  if (target) headers['X-Draft-Revision'] = target.revision;
  return requestJson<FileApiResults['draft-delete']>(url, { method: 'DELETE', headers });
}

export function backupDownloadUrl(path: string, id: string) {
  return root + 'backup-download?' + new URLSearchParams({ path, id });
}

export function downloadUrl(path: string) {
  return root + 'download?' + new URLSearchParams({ path });
}

export async function previewBytes(path: string, signal: AbortSignal) {
  const response = await request(root + 'preview?' + new URLSearchParams({ path }), { signal });
  return {
    data: new Uint8Array(await response.arrayBuffer()),
    mime: response.headers.get('Content-Type') || ''
  };
}

// XHR provides upload progress and a cancel handle while using the same HTTP session.
export function upload(
  file: File,
  path: string,
  overwrite: boolean,
  expectedFingerprint: string,
  onProgress: (event: ProgressEvent) => void
) {
  const params = new URLSearchParams({ path, overwrite: overwrite ? '1' : '0', expectedFingerprint });
  const xhr = new XMLHttpRequest();
  const complete = new Promise<void>((resolve, reject) => {
    xhr.open('POST', root + 'upload?' + params);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.addEventListener('progress', onProgress);
    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let message: string | undefined;
      try {
        message = JSON.parse(xhr.responseText).error;
      } catch {}
      reject(requestError(xhr.status, message || '上传失败'));
    });
    xhr.addEventListener('error', () => reject(new Error('上传连接中断')));
    xhr.addEventListener('abort', () => reject(new Error('上传已取消')));
    xhr.send(file);
  });
  return { complete, cancel: () => xhr.abort() };
}
