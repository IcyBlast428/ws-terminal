import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { errorCode } from './filesystem-context';

export interface Snapshot {
  folder: string;
  id: string;
  size: number;
}

export const backupId = /^\d+-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

// Pin the Linux directory through a descriptor. Never follow a replaced hash folder.
export async function withBackupFolder<T>(
  root: string,
  folder: string,
  run: (directory: string) => Promise<T>
): Promise<T> {
  const handle = await fs.open(path.join(root, folder), constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    return await run(`/proc/self/fd/${handle.fd}`);
  } finally {
    await handle.close();
  }
}

type Discard = (snapshot: Snapshot) => Promise<void>;

// Map and Set iteration both preserve insertion order, oldest snapshot first.
export class BackupIndex {
  private readonly all = new Map<string, Snapshot>();
  private readonly byFolder = new Map<string, Set<Snapshot>>();
  private bytes = 0;

  add(item: Snapshot) {
    // A concurrent scan may already have observed the same in-progress snapshot.
    this.remove(item);
    const versions = this.byFolder.get(item.folder) ?? new Set<Snapshot>();
    versions.add(item);
    this.byFolder.set(item.folder, versions);
    this.all.set(item.folder + '/' + item.id, item);
    this.bytes += item.size;
  }

  remove({ folder, id }: Snapshot) {
    const key = folder + '/' + id;
    const existing = this.all.get(key);
    if (!existing) return;
    this.all.delete(key);
    this.bytes -= existing.size;
    const versions = this.byFolder.get(folder);
    versions?.delete(existing);
    if (!versions?.size) this.byFolder.delete(folder);
  }

  async prune(count: number, bytes: number, discard: Discard, incoming?: Snapshot) {
    const folders = incoming ? [incoming.folder] : this.byFolder.keys();
    const limit = count - (incoming ? 1 : 0);
    for (const folder of folders) {
      const versions = this.byFolder.get(folder);
      if (!versions || versions.size <= limit) continue;
      for (const item of versions) {
        if (versions.size <= limit) break;
        await discard(item);
        this.remove(item);
      }
    }
    const available = bytes - (incoming?.size ?? 0);
    if (this.bytes <= available) return;
    for (const item of this.all.values()) {
      if (this.bytes <= available) break;
      await discard(item);
      this.remove(item);
    }
  }

  static async scan(root: string): Promise<BackupIndex> {
    const result = new BackupIndex();
    const snapshots: (Snapshot & { time: number })[] = [];
    const folders = await fs.readdir(root, { withFileTypes: true }).catch((error: unknown) => {
      if (errorCode(error) === 'ENOENT') return [];
      throw error;
    });
    for (const dirent of folders) {
      if (!dirent.isDirectory() || !/^[a-f0-9]{64}$/.test(dirent.name)) continue;
      const folder = dirent.name;
      try {
        await withBackupFolder(root, folder, async (directory) => {
          for (const name of await fs.readdir(directory)) {
            if (!name.endsWith('.data')) continue;
            const id = name.slice(0, -5);
            if (!backupId.test(id)) continue;
            // Interrupted backups still take space. Count real bytes, never trust the sidecar.
            const stat = await fs.lstat(path.join(directory, name)).catch((error: unknown) => {
              if (errorCode(error) === 'ENOENT') return null;
              throw error;
            });
            if (stat?.isFile()) snapshots.push({ folder, id, size: stat.size, time: stat.mtimeMs });
          }
        });
      } catch (error) {
        if (errorCode(error) !== 'ENOENT') throw error;
      }
    }
    snapshots.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
    for (const item of snapshots) result.add(item);
    return result;
  }
}
