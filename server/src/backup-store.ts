import { constants } from 'node:fs';
import fs, { type FileHandle } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Backup } from '../../shared/filesystem';
import type { Config } from './config';
import { errorCode, physicalPath } from './filesystem-context';
import {
  downloadChunks,
  invalidBackup,
  isText,
  readBytes,
  withRegularBackup,
  withSnapshot
} from './backup-data';
import { BackupIndex, backupId, type Snapshot, withBackupFolder } from './backup-index';

type BackupConfig = Pick<
  Config,
  'backupDir' | 'backupCount' | 'backupMaxBytes' | 'maxFileBytes' | 'maxTransferBytes'
>;
type Change = { operation: 'add' | 'remove'; item: Snapshot };

function folderFor(filePath: string) {
  return crypto.createHash('sha256').update(filePath).digest('hex');
}

async function unlinkIfPresent(name: string) {
  try {
    await fs.unlink(name);
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error;
  }
}

function tooLarge() {
  return Object.assign(new Error('Existing file exceeds the backup storage limit'), { code: 'EFBIG' });
}

export class BackupStore {
  private index?: BackupIndex;
  private queue: Promise<void> = Promise.resolve();
  private rebuilding?: Promise<void>;
  private changes?: Change[];
  private lastTimestamp = 0;

  constructor(private readonly config: BackupConfig) {}

  private exclusive(operation: () => Promise<void>): Promise<void> {
    const pending = this.queue.catch(() => {}).then(operation);
    this.queue = pending;
    return pending;
  }

  // Scan without holding up writes. At publication, merge all intervening creations
  // and evictions in commit order, then enforce the quotas against the new index.
  reconcile(): Promise<void> {
    if (!this.config.backupCount) return Promise.resolve();
    if (this.rebuilding) return this.rebuilding;
    const changes: Change[] = [];
    this.changes = changes;
    this.rebuilding = BackupIndex.scan(this.config.backupDir)
      .then((index) =>
        this.exclusive(async () => {
          // A failed rollback may have left files that this scan did not see.
          if (changes !== this.changes) throw new Error('Backup inventory changed during a failed rollback');
          for (const { operation, item } of changes) index[operation](item);
          this.changes = undefined;
          await index.prune(this.config.backupCount, this.config.backupMaxBytes, (item) => this.discard(item));
          this.index = index;
        })
      )
      .catch((error: unknown) => {
        // Do not authorize overwrites against an incomplete or stale inventory.
        this.index = undefined;
        throw error;
      })
      .finally(() => {
        this.changes = undefined;
        this.rebuilding = undefined;
      });
    return this.rebuilding;
  }

  private async discard(item: Snapshot) {
    try {
      await withBackupFolder(this.config.backupDir, item.folder, async (directory) => {
        await unlinkIfPresent(path.join(directory, item.id + '.data'));
        await unlinkIfPresent(path.join(directory, item.id + '.json'));
      });
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') throw error;
    }
    this.changes?.push({ operation: 'remove', item });
  }

  async create(filePath: string, buffer?: Buffer): Promise<void> {
    const { backupCount, backupMaxBytes, backupDir } = this.config;
    if (!backupCount) return;
    if (buffer && buffer.length > backupMaxBytes) throw tooLarge();
    if (!this.index) await this.reconcile();
    await this.exclusive(async () => {
      const index = this.index;
      if (!index) throw new Error('Backup inventory unavailable');
      const folder = folderFor(filePath);
      await fs.mkdir(path.join(backupDir, folder), { recursive: true, mode: 0o700 });
      await withBackupFolder(backupDir, folder, async (directory) => {
        this.lastTimestamp = Math.max(Date.now(), this.lastTimestamp + 1);
        const id = `${this.lastTimestamp}-${crypto.randomUUID()}`;
        const dataPath = path.join(directory, id + '.data');
        const metaPath = path.join(directory, id + '.json');
        const item: Snapshot = { folder, id, size: 0 };
        let dataCreated = false;
        let metadataCreated = false;
        try {
          if (buffer) {
            const handle = await fs.open(dataPath, 'wx', 0o600);
            dataCreated = true;
            try {
              await handle.writeFile(buffer);
            } finally {
              await handle.close();
            }
          } else {
            const source = await physicalPath(filePath);
            if ((await fs.stat(source)).size > backupMaxBytes) throw tooLarge();
            await fs.copyFile(source, dataPath, constants.COPYFILE_EXCL);
            dataCreated = true;
            await fs.chmod(dataPath, 0o600);
          }
          item.size = (await fs.lstat(dataPath)).size;
          if (item.size > backupMaxBytes) throw tooLarge();
          const text =
            item.size <= this.config.maxFileBytes &&
            (buffer
              ? isText(buffer)
              : await withRegularBackup(dataPath, async (handle, size) => {
                  if (size !== item.size) throw invalidBackup();
                  return isText(await readBytes(handle, size));
                }));
          const metadata: Backup = {
            id,
            path: filePath,
            size: item.size,
            createdAt: new Date().toISOString(),
            text
          };
          const handle = await fs.open(metaPath, 'wx', 0o600);
          metadataCreated = true;
          try {
            await handle.writeFile(JSON.stringify(metadata));
          } finally {
            await handle.close();
          }
          await index.prune(backupCount, backupMaxBytes, (old) => this.discard(old), item);
          index.add(item);
          this.changes?.push({ operation: 'add', item });
        } catch (error) {
          try {
            try {
              if (metadataCreated) await unlinkIfPresent(metaPath);
            } finally {
              if (dataCreated) await unlinkIfPresent(dataPath);
            }
            this.changes?.push({ operation: 'remove', item });
          } catch (cleanupError) {
            this.index = undefined;
            this.changes = undefined;
            throw cleanupError;
          }
          throw error;
        }
      });
    });
  }

  async list(filePath: string): Promise<Backup[]> {
    try {
      return await withBackupFolder(this.config.backupDir, folderFor(filePath), async (directory) => {
        const items: Backup[] = [];
        for (const name of await fs.readdir(directory)) {
          if (!name.endsWith('.json')) continue;
          const id = name.slice(0, -5);
          if (!backupId.test(id)) continue;
          try {
            const item = await withSnapshot(directory, filePath, id, async (handle, info) => {
              // Versions before 1.5 have no cached classification. Inspect those only on demand.
              const text =
                info.size <= this.config.maxFileBytes &&
                (info.text ?? isText(await readBytes(handle, info.size)));
              return { ...info, text };
            });
            items.push(item);
          } catch {
            // Ignore incomplete snapshots without losing the rest of the history.
          }
        }
        return items.sort((a, b) => b.id.localeCompare(a.id));
      });
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return [];
      throw error;
    }
  }

  private read<T>(filePath: string, id: unknown, run: (handle: FileHandle, info: Backup) => Promise<T>) {
    if (typeof id !== 'string' || !backupId.test(id)) throw invalidBackup();
    return withBackupFolder(this.config.backupDir, folderFor(filePath), (directory) =>
      withSnapshot(directory, filePath, id, run)
    );
  }

  async content(filePath: string, id: unknown) {
    return this.read(filePath, id, async (handle, info) => {
      if (info.size > this.config.maxFileBytes)
        throw Object.assign(new Error('Backup is too large for the editor'), { code: 'EFBIG' });
      const bytes = await readBytes(handle, info.size);
      if (!isText(bytes)) throw Object.assign(new Error('Backup is not UTF-8 text'), { code: 'EILSEQ' });
      return { path: filePath, id: info.id, content: bytes.toString(), size: info.size };
    });
  }

  async download(filePath: string, id: unknown, res: ServerResponse) {
    return this.read(filePath, id, async (handle, info) => {
      if (info.size > this.config.maxTransferBytes)
        throw Object.assign(new Error('Transfer size limit exceeded'), { code: 'EFBIG' });
      const name = encodeURIComponent(path.posix.basename(filePath)).replace(
        /['()*]/g,
        (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase()
      );
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': info.size,
        'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename*=UTF-8''${name}`
      });
      await pipeline(downloadChunks(handle, info.size), res);
      return { path: filePath, id: info.id, size: info.size, operation: 'backup-download' };
    });
  }
}
