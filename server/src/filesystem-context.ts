import fs from 'node:fs/promises';
import path from 'node:path';
import type { Config } from './config';

let root = '/';

export function errorCode(error: unknown): string {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : 'EIO';
}

export function configureFilesystem(config: Pick<Config, 'hostMode'>) {
  root = config.hostMode ? '/proc/1/root' : '/';
}

// Resolve absolute symlinks inside the host root, rather than the container root.
export async function physicalPath(value: string, followFinal = true, filesystemRoot = root): Promise<string> {
  if (filesystemRoot === '/') return value;
  let pending = path.posix.normalize(value).split('/').filter(Boolean);
  const resolved: string[] = [];
  let links = 0;
  while (pending.length) {
    const part = pending.shift()!;
    if (part === '.') continue;
    if (part === '..') {
      resolved.pop();
      continue;
    }
    const candidate = `${filesystemRoot}/${[...resolved, part].join('/')}`;
    let stat;
    try {
      stat = await fs.lstat(candidate);
    } catch (error) {
      if (errorCode(error) !== 'ENOENT' || pending.length) throw error;
      resolved.push(part);
      break;
    }
    if (stat.isSymbolicLink() && (followFinal || pending.length)) {
      if (++links > 40) throw Object.assign(new Error('Too many symbolic links'), { code: 'ELOOP' });
      const target = await fs.readlink(candidate);
      if (target.startsWith('/')) resolved.length = 0;
      pending = [...target.split('/').filter(Boolean), ...pending];
    } else {
      resolved.push(part);
    }
  }
  return `${filesystemRoot}/${resolved.join('/')}`;
}
