import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DirectoryEntry, DirectoryPage } from '../../shared/filesystem';

export interface DirectoryOptions {
  offset?: number | string;
  query?: string;
  revision?: string;
}

export interface DirectoryRequest {
  directoryPath: string;
  diskPath: string;
  limit: number;
  showHidden: boolean;
  options: DirectoryOptions;
}

type ListingEntry = Pick<fs.Dirent, 'name' | 'isFile' | 'isDirectory' | 'isSymbolicLink'>;
type Row = [name: string, type: DirectoryEntry['type']];

function pageOptions(options: DirectoryOptions) {
  const query = typeof options.query === 'string' ? options.query.trim().toLowerCase() : '';
  const offset = Number(options.offset || 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || query.length > 255)
    throw Object.assign(new Error('Invalid directory page'), { code: 'EINVAL' });
  return { query, offset, revision: options.revision };
}

function directoryChanged() {
  return Object.assign(new Error('Directory changed; refresh before loading more'), { code: 'ESTALE' });
}

function snapshot(directoryPath: string, dirents: ListingEntry[], showHidden: boolean, query: string) {
  const rows: Row[] = [];
  for (const entry of dirents) {
    if (!showHidden && entry.name.startsWith('.')) continue;
    if (query && !entry.name.toLowerCase().includes(query)) continue;
    const type = entry.isDirectory()
      ? 'directory'
      : entry.isFile()
        ? 'file'
        : entry.isSymbolicLink()
          ? 'symlink'
          : 'other';
    rows.push([entry.name, type]);
  }
  rows.sort(([a, leftType], [b, rightType]) => {
    if ((leftType === 'directory') !== (rightType === 'directory')) return leftType === 'directory' ? -1 : 1;
    return a.localeCompare(b) || (a < b ? -1 : a > b ? 1 : 0);
  });
  // Keep the exact revision format used by clients before caching was introduced.
  const serialized = JSON.stringify([directoryPath, showHidden, query, rows]);
  const revision = crypto.createHash('sha256').update(serialized).digest('hex');
  // Charge UTF-16 text plus a conservative allowance for each tuple, string and array slot.
  const bytes = 2 * serialized.length + rows.length * 128 + 512;
  return { directoryPath, query, rows, revision, bytes };
}

type Snapshot = ReturnType<typeof snapshot>;

function page(
  data: Snapshot,
  limit: number,
  { offset, revision }: ReturnType<typeof pageOptions>
): DirectoryPage {
  if (revision && revision !== data.revision) throw directoryChanged();
  const total = data.rows.length;
  const end = offset + limit;
  return {
    entries: data.rows.slice(offset, end).map(([name, type]) => ({
      name,
      path: path.posix.join(data.directoryPath, name),
      type
    })),
    truncated: end < total,
    nextOffset: end < total ? end : null,
    total,
    offset,
    query: data.query,
    revision: data.revision
  };
}

export function formatDirectoryEntries(
  directoryPath: string,
  dirents: ListingEntry[],
  limit: number,
  showHidden = false,
  options: DirectoryOptions = {}
): DirectoryPage {
  const request = pageOptions(options);
  return page(snapshot(directoryPath, dirents, showHidden, request.query), limit, request);
}

const limits = {
  maxBytes: 32 * 1024 * 1024,
  maxEntries: 150_000,
  maxSnapshots: 64,
  ttlMs: 10_000
};

function fingerprint(diskPath: string): string {
  const { dev, ino, mtimeNs, ctimeNs } = fs.statSync(diskPath, { bigint: true });
  return `${dev}:${ino}:${mtimeNs}:${ctimeNs}`;
}

type Cached = Snapshot & { identity: string; expires: number };

// Only the directory worker performs synchronous I/O. No Dirents, absolute child paths or
// file sizes survive a request, and no directory-wide arrays cross the thread boundary.
export class DirectoryCache {
  private readonly items = new Map<string, Cached>();
  private bytes = 0;
  private entries = 0;

  constructor(
    private readonly budget = limits,
    private readonly now = () => performance.now()
  ) {}

  private remove(key: string, data: Cached) {
    this.items.delete(key);
    this.bytes -= data.bytes;
    this.entries -= data.rows.length;
  }

  invalidate(directories: Set<string> | null) {
    const now = this.now();
    for (const [key, data] of this.items) {
      const parent = data.directoryPath.replace(/\/$/, '') || '/';
      if (!directories || directories.has(parent) || data.expires <= now) this.remove(key, data);
    }
  }

  private remember(key: string, data: Snapshot, identity: string) {
    const { maxEntries, maxBytes, maxSnapshots, ttlMs } = this.budget;
    const bytes = data.bytes + key.length * 2;
    if (bytes > maxBytes || data.rows.length > maxEntries || maxSnapshots < 1) return;
    for (const [oldest, item] of this.items) {
      if (
        this.items.size < maxSnapshots &&
        this.bytes + bytes <= maxBytes &&
        this.entries + data.rows.length <= maxEntries
      )
        break;
      this.remove(oldest, item);
    }
    this.items.set(key, { ...data, identity, bytes, expires: this.now() + ttlMs });
    this.entries += data.rows.length;
    this.bytes += bytes;
  }

  list(
    { directoryPath, diskPath, limit, showHidden, options }: DirectoryRequest,
    invalidated: Set<string> | null = new Set()
  ): DirectoryPage {
    this.invalidate(invalidated);
    const request = pageOptions(options);
    const key = JSON.stringify([directoryPath, diskPath, showHidden, request.query]);
    let identity = fingerprint(diskPath);
    const cached = this.items.get(key);
    if (cached) {
      if (cached.identity === identity) {
        this.items.delete(key);
        this.items.set(key, cached);
        return page(cached, limit, request);
      }
      this.remove(key, cached);
    }

    // procfs and sysfs can change membership without updating directory timestamps.
    const { type } = fs.statfsSync(diskPath);
    const cacheable = type !== 0x9fa0 && type !== 0x62656572;
    for (let attempt = 0; attempt < 2; attempt++) {
      const dirents = fs.readdirSync(diskPath, { withFileTypes: true });
      if (cacheable) {
        const after = fingerprint(diskPath);
        if (identity !== after) {
          identity = after;
          continue;
        }
      }
      const data = snapshot(directoryPath, dirents, showHidden, request.query);
      if (cacheable) this.remember(key, data, identity);
      return page(data, limit, request);
    }
    throw directoryChanged();
  }
}
