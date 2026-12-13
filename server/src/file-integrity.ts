import fs, { type FileHandle } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { errorCode, physicalPath } from './filesystem-context';

const run = promisify(execFile);
const stale = () => Object.assign(new Error('File changed on disk'), { code: 'ESTALE' });

export function fingerprint(stat: Stats): string {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
}

// Resolve the logical path again: the open handle can outlive a rename or symlink change.
export async function verifyTarget(filePath: string, expectedStat: Stats): Promise<void> {
  let current;
  try {
    current = await fs.stat(await physicalPath(filePath));
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(errorCode(error))) throw stale();
    throw error;
  }
  if (fingerprint(current) !== fingerprint(expectedStat)) throw stale();
}

// In-place writes preserve hard links and permissions. These checks detect conflicts
// across awaits but cannot exclude writers outside this process.
export async function verifyContents(
  filePath: string,
  handle: FileHandle,
  size: number,
  version: string,
  snapshot?: Stats
): Promise<Stats> {
  const stat = snapshot || (await handle.stat());
  if (stat.size !== size) throw stale();
  const hash = crypto.createHash('sha256');
  const buffer = Buffer.allocUnsafe(Math.min(65536, size));
  let offset = 0;
  while (offset < size) {
    const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, size - offset), offset);
    if (!bytesRead) throw stale();
    hash.update(buffer.subarray(0, bytesRead));
    offset += bytesRead;
  }
  if (hash.digest('hex') !== version) throw stale();
  await verifyTarget(filePath, stat);
  return stat;
}

// GNU mv uses a no-replace rename on Linux. A skipped move can still exit successfully.
export async function moveExclusive(source: string, target: string): Promise<void> {
  const original = await fs.lstat(source);
  if (original.dev !== (await fs.stat(path.dirname(target))).dev) {
    throw Object.assign(new Error('Cross-filesystem moves are not supported; copy first'), { code: 'EXDEV' });
  }
  await run('/usr/bin/mv', ['--no-clobber', '--no-target-directory', '--', source, target], {
    timeout: 30000,
    maxBuffer: 8192,
    env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }
  });
  const remaining = await fs.lstat(source).catch((error) => {
    if (errorCode(error) !== 'ENOENT') throw error;
    return null;
  });
  if (remaining)
    throw Object.assign(new Error('Destination already exists; nothing was overwritten'), { code: 'EEXIST' });
  const moved = await fs.lstat(target);
  if (moved.dev !== original.dev || moved.ino !== original.ino) throw stale();
}
