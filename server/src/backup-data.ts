import { isUtf8 } from 'node:buffer';
import { constants } from 'node:fs';
import fs, { type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import type { Backup } from '../../shared/filesystem';
import { errorCode } from './filesystem-context';

export function invalidBackup() {
  return Object.assign(new Error('Invalid backup'), { code: 'EINVAL' });
}

function changedBackup() {
  return Object.assign(new Error('Backup size changed'), { code: 'ESTALE' });
}

export function isText(bytes: Buffer): boolean {
  return !bytes.includes(0) && isUtf8(bytes);
}

export async function withRegularBackup<T>(
  file: string,
  run: (handle: FileHandle, size: number) => Promise<T>
) {
  const handle = await fs
    .open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    .catch((error: unknown) => {
      if (errorCode(error) === 'ELOOP') throw invalidBackup();
      throw error;
    });
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || !Number.isSafeInteger(stat.size)) throw invalidBackup();
    return await run(handle, stat.size);
  } finally {
    await handle.close();
  }
}

// Use the checked length even if another process appends to a snapshot while it is being read.
export async function readBytes(handle: FileHandle, size: number, start = 0): Promise<Buffer> {
  const bytes = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const { bytesRead } = await handle.read(bytes, offset, size - offset, start + offset);
    if (!bytesRead) throw changedBackup();
    offset += bytesRead;
  }
  return bytes;
}

export async function* downloadChunks(handle: FileHandle, size: number) {
  const chunkSize = 64 * 1024;
  for (let offset = 0; offset < size; offset += chunkSize) {
    yield await readBytes(handle, Math.min(chunkSize, size - offset), offset);
  }
}

async function metadata(file: string, filePath: string, id: string): Promise<Backup> {
  const bytes = await withRegularBackup(file, (handle, size) => {
    if (size > 65536) throw invalidBackup();
    return readBytes(handle, size);
  });
  if (!isUtf8(bytes)) throw invalidBackup();
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString());
  } catch {
    throw invalidBackup();
  }
  if (
    !value ||
    typeof value !== 'object' ||
    !('id' in value) ||
    value.id !== id ||
    !('path' in value) ||
    value.path !== filePath ||
    !('size' in value) ||
    typeof value.size !== 'number' ||
    !Number.isSafeInteger(value.size) ||
    value.size < 0 ||
    !('createdAt' in value) ||
    typeof value.createdAt !== 'string'
  )
    throw invalidBackup();
  const text = 'text' in value && typeof value.text === 'boolean' ? value.text : undefined;
  return { id, path: filePath, size: value.size, createdAt: value.createdAt, text };
}

export async function withSnapshot<T>(
  directory: string,
  filePath: string,
  id: string,
  run: (handle: FileHandle, info: Backup) => Promise<T>
) {
  const info = await metadata(path.join(directory, id + '.json'), filePath, id);
  return withRegularBackup(path.join(directory, id + '.data'), (handle, size) => {
    if (size !== info.size) throw changedBackup();
    return run(handle, info);
  });
}
