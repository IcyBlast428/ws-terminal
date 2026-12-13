export function normalizePath(value: unknown) {
  if (typeof value !== 'string' || !value.startsWith('/')) {
    return '';
  }
  const segments = [];
  for (const segment of value.split('/')) {
    if (!segment || segment === '.') {
      continue;
    }
    if (segment === '..') {
      segments.pop();
    } else {
      segments.push(segment);
    }
  }
  return `/${segments.join('/')}`;
}

export function basename(value: string) {
  const normalized = normalizePath(value);
  if (!normalized || normalized === '/') {
    return '/';
  }
  return normalized.slice(normalized.lastIndexOf('/') + 1);
}

export function dirname(value: string) {
  const normalized = normalizePath(value);
  if (!normalized || normalized === '/') {
    return '/';
  }
  const index = normalized.lastIndexOf('/');
  return index <= 0 ? '/' : normalized.slice(0, index);
}

export function containsPath(parent: string, path: string) {
  return path === parent || path.startsWith(`${parent}/`);
}

export function validateEntryName(name: string) {
  if (
    !name ||
    name === '.' ||
    name === '..' ||
    name.includes('\0') ||
    name.includes('/') ||
    name.includes('\\')
  ) {
    return '名称不能为空，不能是 . 或 ..，也不能包含路径分隔符';
  }
  if (new TextEncoder().encode(name).length > 255) {
    return '名称过长';
  }
  return '';
}
