import type { diffLines as compareLines } from 'diff';

const statusMessages: Record<number, string> = {
  401: '登录已过期，请重新登录后重试',
  403: '访问被拒绝，请检查文件权限或代理设置',
  404: '目标不存在，可能已被删除或会话已结束',
  409: '内容发生变化，请刷新或合并后重试',
  413: '超过大小限制',
  429: '请求或容量达到限制，请稍后重试',
  502: '反向代理无法连接后端服务',
  503: '服务暂时不可用',
  504: '反向代理等待后端超时'
};

export function errorText(error: unknown): string {
  if (!error || typeof error !== 'object') return String(error);
  const { message, status, name, kind } = error as Record<string, unknown>;
  if (name === 'AbortError' || name === 'TimeoutError') return '请求超时或已取消，可以重试';
  if (kind === 'network') return '网络连接失败，请检查网络或代理后重试';
  const detail = typeof message === 'string' && message ? message : String(error);
  const prefix = typeof status === 'number' && statusMessages[status];
  if (!prefix) return detail;
  return /^请求失败|^Unauthorized$/.test(detail) ? prefix : prefix + '：' + detail;
}

export function needsPasteApproval(text: string) {
  return /[\r\n\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text);
}
export function pastePreview(text: string) {
  return text.replace(
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,
    (value) => '\\x' + value.charCodeAt(0).toString(16).padStart(2, '0')
  );
}
export function topLevelPaths(paths: readonly string[]) {
  const unique = [...new Set(paths)];
  return unique.filter((value) => !unique.some((parent) => parent !== value && value.startsWith(`${parent}/`)));
}
export function breadcrumbs(value: string) {
  let current = '';
  return [
    { name: '/', path: '/' },
    ...value
      .split('/')
      .filter(Boolean)
      .map((name) => ({ name, path: (current += '/' + name) }))
  ];
}
// CodeMirror exposes LF, while the disk snapshot can contain a mix of separators.
// The final separator is kept outside the editor, including for a one-line file.
export function parseDocument(source: string) {
  const bom = source.startsWith('\uFEFF') ? '\uFEFF' : '';
  const finalNewline = source.match(/(?:\r\n?|\n)$/)?.[0] || '';
  const body = source.slice(bom.length, source.length - finalNewline.length);
  const lineEnding = source.match(/\r\n?|\n/)?.[0] || '\n';
  const text = body.replace(/\r\n?/g, '\n');
  const mixed =
    text.replace(/\n/g, lineEnding) !== body || Boolean(finalNewline && finalNewline !== lineEnding);
  return { source, text, bom, lineEnding, finalNewline, mixed };
}

export type DocumentFormat = ReturnType<typeof parseDocument>;

export function serializeDocument(format: DocumentFormat, text: string, diffLines: typeof compareLines) {
  if (text === format.text) return format.source;
  const { bom, lineEnding, finalNewline } = format;
  if (!format.mixed) return bom + text.replace(/\n/g, lineEnding) + finalNewline;
  // Append a sentinel LF so the last line participates in alignment even without
  // a trailing newline. New lines use the first separator found in the file.
  const changes = diffLines(format.text + '\n', text + '\n', { timeout: 500, maxEditLength: 4000 });
  if (!changes) throw new Error('修改范围过大，无法保留混合换行符。请分批修改后再保存。');
  const original = format.source.match(/\r\n?|\n/g) || [];
  const endings: string[] = [];
  let offset = 0;
  let removed = 0;
  for (const part of changes) {
    if (part.removed) {
      removed = part.count;
      offset += part.count;
      continue;
    }
    for (let i = 0; i < part.count; i++) {
      const index = part.added ? offset - removed + i : offset + i;
      endings.push(part.added && i >= removed ? lineEnding : original[index] || lineEnding);
    }
    if (!part.added) offset += part.count;
    removed = 0;
  }
  let line = 0;
  return bom + text.replace(/\n/g, () => endings[line++]) + finalNewline;
}

export function matchesWriteResult(result: unknown, path: string, content: string): boolean {
  if (!result || typeof result !== 'object') return false;
  const snapshot = result as Record<string, unknown>;
  return (
    snapshot.path === path &&
    snapshot.content === content &&
    snapshot.size === new TextEncoder().encode(content).length &&
    typeof snapshot.version === 'string' &&
    /^[a-f0-9]{64}$/.test(snapshot.version)
  );
}

export const WorkbenchModel = {
  errorText,
  needsPasteApproval,
  pastePreview,
  topLevelPaths,
  breadcrumbs,
  parseDocument,
  serializeDocument,
  matchesWriteResult
};
