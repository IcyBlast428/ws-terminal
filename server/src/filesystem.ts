import type { DirectoryEntry, DirectoryPage, TextFile, FileMutation } from '../../shared/filesystem';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { physicalPath } from './filesystem-context';
import { moveExclusive, verifyContents } from './file-integrity';

export interface DirectoryOptions {
  offset?: number | string;
  query?: string;
  revision?: string;
}

type BeforeWrite = (path: string, content: Buffer) => Promise<void>;
type ListingEntry = Pick<fs.Dirent, 'name' | 'isFile' | 'isDirectory' | 'isSymbolicLink'>;

export function normalizeDirectoryPath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096 || value.includes('\0')) {
    return null;
  }
  if (!path.posix.isAbsolute(value)) {
    return null;
  }
  return path.posix.normalize(value);
}

export function formatDirectoryEntries(
  directoryPath: string,
  dirents: ListingEntry[],
  limit: number,
  showHidden = false,
  options: DirectoryOptions = {}
): DirectoryPage {
  const query = typeof options.query === 'string' ? options.query.trim().toLowerCase() : '';
  const offset = Number(options.offset || 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || query.length > 255)
    throw Object.assign(new Error('Invalid directory page'), { code: 'EINVAL' });
  const entries = dirents
    .filter(
      (entry) =>
        (showHidden || !entry.name.startsWith('.')) && (!query || entry.name.toLowerCase().includes(query))
    )
    .map(
      (entry): DirectoryEntry => ({
        name: entry.name,
        path: path.posix.join(directoryPath, entry.name),
        type: entry.isDirectory()
          ? 'directory'
          : entry.isFile()
            ? 'file'
            : entry.isSymbolicLink()
              ? 'symlink'
              : 'other'
      })
    );
  entries.sort((left, right) => {
    if (left.type === 'directory' && right.type !== 'directory') {
      return -1;
    }
    if (left.type !== 'directory' && right.type === 'directory') {
      return 1;
    }
    return (
      left.name.localeCompare(right.name) || (left.name < right.name ? -1 : left.name > right.name ? 1 : 0)
    );
  });
  const revision = crypto
    .createHash('sha256')
    .update(
      JSON.stringify([directoryPath, showHidden, query, entries.map((entry) => [entry.name, entry.type])])
    )
    .digest('hex');
  if (options.revision && options.revision !== revision)
    throw Object.assign(new Error('Directory changed; refresh before loading more'), { code: 'ESTALE' });
  return {
    entries: entries.slice(offset, offset + limit),
    truncated: entries.length > offset + limit,
    nextOffset: offset + limit < entries.length ? offset + limit : null,
    total: entries.length,
    offset,
    query,
    revision
  };
}

export async function listDirectory(
  value: unknown,
  limit: number,
  showHidden = false,
  options: DirectoryOptions = {}
): Promise<DirectoryPage & { path: string }> {
  const directoryPath = normalizeDirectoryPath(value);
  if (!directoryPath) {
    throw Object.assign(new Error('Invalid directory path'), { code: 'EINVAL' });
  }
  const dirents = await fs.promises.readdir(await physicalPath(directoryPath), { withFileTypes: true });
  const formatted = formatDirectoryEntries(directoryPath, dirents, limit, showHidden, options);
  const files = formatted.entries.filter((entry) => entry.type === 'file');
  for (let index = 0; index < files.length; index += 16) {
    const batch = files.slice(index, index + 16);
    await Promise.all(
      batch.map(async (entry) => {
        try {
          const stat = await fs.promises.stat(await physicalPath(entry.path));
          entry.size = stat.size;
        } catch {
          entry.size = null;
        }
      })
    );
  }
  return {
    path: directoryPath,
    ...formatted
  };
}

export async function readTextFile(value: unknown, maxBytes: number): Promise<TextFile> {
  const filePath = normalizeDirectoryPath(value);
  if (!filePath) {
    throw Object.assign(new Error('Invalid file path'), { code: 'EINVAL' });
  }

  const diskPath = await physicalPath(filePath);
  const stat = await fs.promises.stat(diskPath);
  if (!stat.isFile()) {
    throw Object.assign(new Error('Not a regular file'), { code: 'EISDIR' });
  }
  if (stat.size > maxBytes) {
    throw Object.assign(new Error('File is too large'), { code: 'EFBIG' });
  }

  const chunks: Buffer[] = [];
  let bytes = 0;
  const stream = fs.createReadStream(diskPath, { highWaterMark: 65536 });
  for await (const chunk of stream) {
    bytes += chunk.length;
    if (bytes > maxBytes) {
      stream.destroy();
      throw Object.assign(new Error('File is too large'), { code: 'EFBIG' });
    }
    chunks.push(chunk);
  }

  const buffer = Buffer.concat(chunks, bytes);
  if (buffer.includes(0)) {
    throw Object.assign(new Error('Binary file'), { code: 'EISBINARY' });
  }
  const content = buffer.toString('utf8');
  if (!Buffer.from(content, 'utf8').equals(buffer)) {
    throw Object.assign(new Error('File is not valid UTF-8'), { code: 'EILSEQ' });
  }
  return {
    path: filePath,
    content,
    size: bytes,
    modifiedAt: stat.mtime.toISOString(),
    version: crypto.createHash('sha256').update(buffer).digest('hex')
  };
}

export function validateEntryName(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    Buffer.byteLength(value, 'utf8') > 255 ||
    value === '.' ||
    value === '..' ||
    value.includes('/') ||
    value.includes('\\') ||
    value.includes('\0')
  ) {
    throw Object.assign(new Error('Invalid entry name'), { code: 'EINVAL' });
  }
  return value;
}

function childPath(parentValue: unknown, nameValue: unknown): string {
  const parentPath = normalizeDirectoryPath(parentValue);
  if (!parentPath) {
    throw Object.assign(new Error('Invalid parent path'), { code: 'EINVAL' });
  }
  const name = validateEntryName(nameValue);
  return path.posix.join(parentPath, name);
}

export async function writeTextFile(
  value: unknown,
  content: unknown,
  expectedVersion: unknown,
  maxBytes: number,
  beforeWrite?: BeforeWrite
): Promise<TextFile> {
  const filePath = normalizeDirectoryPath(value);
  if (!filePath || typeof content !== 'string' || typeof expectedVersion !== 'string') {
    throw Object.assign(new Error('Invalid file save request'), { code: 'EINVAL' });
  }
  const contentBuffer = Buffer.from(content, 'utf8');
  if (contentBuffer.includes(0)) throw Object.assign(new Error('Binary file'), { code: 'EISBINARY' });
  if (contentBuffer.length > maxBytes) {
    throw Object.assign(new Error('File is too large'), { code: 'EFBIG' });
  }

  const handle = await fs.promises.open(await physicalPath(filePath), 'r+');
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) {
      throw Object.assign(new Error('Not a regular file'), { code: 'EISDIR' });
    }
    if (stat.size > maxBytes) {
      throw Object.assign(new Error('File is too large'), { code: 'EFBIG' });
    }
    const current = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < current.length) {
      const { bytesRead } = await handle.read(current, offset, current.length - offset, offset);
      if (bytesRead === 0) {
        break;
      }
      offset += bytesRead;
    }
    const currentBuffer = offset === current.length ? current : current.subarray(0, offset);
    const currentVersion = crypto.createHash('sha256').update(currentBuffer).digest('hex');
    if (currentVersion !== expectedVersion) {
      throw Object.assign(new Error('File changed on disk'), { code: 'ESTALE' });
    }
    if (beforeWrite) await beforeWrite(filePath, currentBuffer);
    await verifyContents(filePath, handle, currentBuffer.length, currentVersion, stat);
    let written = 0;
    while (written < contentBuffer.length) {
      const result = await handle.write(contentBuffer, written, contentBuffer.length - written, written);
      if (!result.bytesWritten) throw new Error('File write stalled');
      written += result.bytesWritten;
    }
    await handle.truncate(contentBuffer.length);
    await handle.sync();
    const version = crypto.createHash('sha256').update(contentBuffer).digest('hex');
    const saved = await verifyContents(filePath, handle, contentBuffer.length, version);
    return {
      path: filePath,
      content: contentBuffer.toString('utf8'),
      size: saved.size,
      modifiedAt: saved.mtime.toISOString(),
      version
    };
  } finally {
    await handle.close();
  }
}

export async function createEntry(
  parentValue: unknown,
  nameValue: unknown,
  entryType: unknown
): Promise<FileMutation> {
  const entryPath = childPath(parentValue, nameValue);
  if (entryType === 'file') {
    const handle = await fs.promises.open(await physicalPath(entryPath), 'wx', 0o600);
    await handle.close();
  } else if (entryType === 'directory') {
    await fs.promises.mkdir(await physicalPath(entryPath), { mode: 0o700 });
  } else {
    throw Object.assign(new Error('Invalid entry type'), { code: 'EINVAL' });
  }
  return { operation: 'create', path: entryPath, entryType };
}

export async function renameEntry(value: unknown, nameValue: unknown): Promise<FileMutation> {
  const sourcePath = normalizeDirectoryPath(value);
  if (!sourcePath || sourcePath === '/') {
    throw Object.assign(new Error('Invalid source path'), { code: 'EINVAL' });
  }
  const destinationPath = childPath(path.posix.dirname(sourcePath), nameValue);
  if (destinationPath === sourcePath) {
    return { operation: 'rename', path: sourcePath, newPath: destinationPath };
  }
  await moveExclusive(await physicalPath(sourcePath, false), await physicalPath(destinationPath, false));
  return { operation: 'rename', path: sourcePath, newPath: destinationPath };
}

export async function deleteEntry(value: unknown): Promise<FileMutation> {
  const entryPath = normalizeDirectoryPath(value);
  if (!entryPath || entryPath === '/') {
    throw Object.assign(new Error('Invalid entry path'), { code: 'EINVAL' });
  }
  const diskPath = await physicalPath(entryPath, false);
  const stat = await fs.promises.lstat(diskPath);
  if (stat.isDirectory()) {
    await fs.promises.rmdir(diskPath);
    return { operation: 'delete', path: entryPath, entryType: 'directory' };
  }
  await fs.promises.unlink(diskPath);
  return { operation: 'delete', path: entryPath, entryType: 'file' };
}

export async function readProcessCwd(pid: number, fallback: string): Promise<string> {
  if (process.platform !== 'linux' || !Number.isInteger(pid)) {
    return fallback;
  }
  try {
    const cwd = await fs.promises.readlink(`/proc/${pid}/cwd`);
    return normalizeDirectoryPath(cwd) || fallback;
  } catch {
    return fallback;
  }
}

export function directoryErrorMessage(error: unknown): string {
  if (!error || typeof error !== 'object' || !('code' in error)) return 'File operation failed';
  switch (error.code) {
    case 'EPERM':
    case 'EACCES':
      return 'Permission denied';
    case 'ENOENT':
      return 'File or directory not found';
    case 'ENOTDIR':
      return 'Not a directory';
    case 'EISDIR':
      return 'Not a regular text file';
    case 'EFBIG':
      return 'File is too large to preview';
    case 'EISBINARY':
    case 'EILSEQ':
      return 'File is not UTF-8 text';
    case 'ESTALE':
      return error instanceof Error && error.message.startsWith('Directory changed')
        ? '目录内容已变化，请刷新后重新加载'
        : 'File changed on disk; reload before saving';
    case 'EEXIST':
      return 'A file or directory with that name already exists';
    case 'ENOTEMPTY':
      return 'Directory is not empty';
    case 'EROFS':
      return 'File system is read-only';
    case 'ENOSPC':
      return 'No space left on device';
    case 'EDQUOT':
      return 'Disk quota exceeded';
    case 'ENAMETOOLONG':
      return 'File or directory name is too long';
    case 'EXDEV':
      return 'Cross-filesystem moves are not supported; copy first';
    case 'EINVAL':
      return 'Invalid file or directory name';
    default:
      return 'File operation failed';
  }
}
