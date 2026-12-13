import type { Backup, DirectorySize, FileMetadata, TextFile } from '../../shared/filesystem';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';

import type { Config } from './config';
import { FileOperations } from './file-operations';
import { fingerprint, verifyTarget, verifyContents } from './file-integrity';
import { errorCode, physicalPath } from './filesystem-context';
import { normalizeDirectoryPath, readTextFile, writeTextFile } from './filesystem';

export { fingerprint };

type FileConfig = Pick<
  Config,
  | 'maxFileBytes'
  | 'maxTransferBytes'
  | 'maxPreviewBytes'
  | 'maxCopyEntries'
  | 'backupCount'
  | 'backupMaxBytes'
  | 'backupDir'
>;

export function validPath(value: unknown): string {
  const result = normalizeDirectoryPath(value);
  if (!result) throw Object.assign(new Error('Invalid path'), { code: 'EINVAL' });
  return result;
}

export function previewType(buffer: Buffer): string | null {
  if (buffer.subarray(0, 5).toString() === '%PDF-') return 'application/pdf';
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) return 'image/jpeg';
  if (/^GIF8[79]a$/.test(buffer.subarray(0, 6).toString())) return 'image/gif';
  if (buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP')
    return 'image/webp';
  if (buffer.subarray(0, 2).toString() === 'BM') return 'image/bmp';
  if (buffer.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0]))) return 'image/x-icon';
  return null;
}

export class FileService {
  readonly operations: FileOperations;
  private readonly locks = new Map<string, Promise<unknown>>();
  private backupQueue = Promise.resolve();

  constructor(private readonly config: FileConfig) {
    this.operations = new FileOperations(config);
  }

  async saveAs(value: unknown, content: unknown): Promise<TextFile> {
    if (typeof content !== 'string') throw Object.assign(new Error('Invalid text content'), { code: 'EINVAL' });
    if (Buffer.byteLength(content) > this.config.maxFileBytes)
      throw Object.assign(new Error('Text exceeds the editor limit'), { code: 'EFBIG' });
    if (content.includes('\0'))
      throw Object.assign(new Error('Not a regular text file'), { code: 'EISBINARY' });
    await this.upload(value, Readable.from([Buffer.from(content)]), false);
    const saved = await readTextFile(value, this.config.maxFileBytes);
    if (saved.content !== content) throw Object.assign(new Error('File changed on disk'), { code: 'ESTALE' });
    return saved;
  }

  private async locked<T>(value: unknown, operation: () => Promise<T>): Promise<T> {
    const key = await physicalPath(validPath(value));
    const previous = this.locks.get(key) || Promise.resolve();
    const pending = previous.catch(() => {}).then(operation);
    this.locks.set(key, pending);
    try {
      return await pending;
    } finally {
      if (this.locks.get(key) === pending) this.locks.delete(key);
    }
  }

  private backupPath(value: unknown): string {
    return path.join(this.config.backupDir, crypto.createHash('sha256').update(validPath(value)).digest('hex'));
  }

  async backups(value: unknown): Promise<Backup[]> {
    const directory = this.backupPath(value);
    let names;
    try {
      names = await fs.promises.readdir(directory);
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return [];
      throw error;
    }
    const items: Backup[] = [];
    for (const name of names.filter((name) => name.endsWith('.json'))) {
      try {
        items.push(JSON.parse(await fs.promises.readFile(path.join(directory, name), 'utf8')));
      } catch {}
    }
    return items.sort((a, b) => b.id.localeCompare(a.id));
  }

  backup(value: string, buffer?: Buffer): Promise<void> {
    const pending = this.backupQueue.catch(() => {}).then(() => this.createBackup(value, buffer));
    this.backupQueue = pending;
    return pending;
  }

  private async createBackup(value: string, buffer?: Buffer): Promise<void> {
    if (!this.config.backupCount) return;
    const directory = this.backupPath(value);
    await fs.promises.mkdir(directory, { recursive: true, mode: 0o700 });
    const id = `${Date.now()}-${crypto.randomUUID()}`;
    const dataPath = path.join(directory, `${id}.data`);
    try {
      if (buffer) await fs.promises.writeFile(dataPath, buffer, { flag: 'wx', mode: 0o600 });
      else {
        await fs.promises.copyFile(await physicalPath(value), dataPath, fs.constants.COPYFILE_EXCL);
        await fs.promises.chmod(dataPath, 0o600);
      }
      const stat = await fs.promises.stat(dataPath);
      await fs.promises.writeFile(
        path.join(directory, `${id}.json`),
        JSON.stringify({ id, path: value, size: stat.size, createdAt: new Date().toISOString() }),
        { flag: 'wx', mode: 0o600 }
      );
      const items = await this.backups(value);
      for (const item of items.slice(this.config.backupCount)) await this.removeBackup(directory, item.id);
      await this.pruneTotal();
    } catch (error) {
      await fs.promises.unlink(dataPath).catch(() => {});
      throw error;
    }
  }

  private async removeBackup(directory: string, id: string): Promise<void> {
    await fs.promises.unlink(path.join(directory, `${id}.data`)).catch(() => {});
    await fs.promises.unlink(path.join(directory, `${id}.json`)).catch(() => {});
  }

  private async pruneTotal(): Promise<void> {
    const files = [];
    for (const folder of await fs.promises.readdir(this.config.backupDir)) {
      if (!/^[a-f0-9]{64}$/.test(folder)) continue;
      const directory = path.join(this.config.backupDir, folder);
      for (const name of await fs.promises.readdir(directory)) {
        if (!name.endsWith('.data')) continue;
        const stat = await fs.promises.stat(path.join(directory, name)).catch(() => null);
        if (stat) files.push({ directory, id: name.slice(0, -5), size: stat.size, time: stat.mtimeMs });
      }
    }
    let total = files.reduce((sum, item) => sum + item.size, 0);
    for (const item of files.sort((a, b) => a.time - b.time)) {
      if (total <= this.config.backupMaxBytes) break;
      await this.removeBackup(item.directory, item.id);
      total -= item.size;
    }
  }

  async backupContent(value: unknown, id: unknown) {
    const filePath = validPath(value);
    if (typeof id !== 'string' || !/^\d+-[a-f0-9-]{36}$/.test(id))
      throw Object.assign(new Error('Invalid backup'), { code: 'EINVAL' });
    const dataPath = path.join(this.backupPath(filePath), `${id}.data`);
    const stat = await fs.promises.stat(dataPath);
    if (stat.size > this.config.maxFileBytes)
      throw Object.assign(new Error('Backup is too large for the editor'), { code: 'EFBIG' });
    const buffer = await fs.promises.readFile(dataPath);
    const content = buffer.toString('utf8');
    if (buffer.includes(0) || !Buffer.from(content).equals(buffer))
      throw Object.assign(new Error('Backup is not UTF-8 text'), { code: 'EILSEQ' });
    return { path: filePath, id, content, size: buffer.length };
  }

  write(value: unknown, content: unknown, expectedVersion: unknown): Promise<TextFile> {
    return this.locked(value, () =>
      writeTextFile(value, content, expectedVersion, this.config.maxFileBytes, (filePath, buffer) =>
        this.backup(filePath, buffer)
      )
    );
  }

  async restore(value: unknown, id: unknown, expectedVersion: unknown): Promise<TextFile> {
    const previous = await this.backupContent(value, id);
    return this.write(value, previous.content, expectedVersion);
  }

  async metadata(value: unknown): Promise<FileMetadata> {
    const filePath = validPath(value);
    const diskPath = await physicalPath(filePath);
    const stat = await fs.promises.stat(diskPath);
    const link = await fs.promises.lstat(await physicalPath(filePath, false));
    return {
      path: filePath,
      size: stat.size,
      mode: (stat.mode & 0o7777).toString(8).padStart(4, '0'),
      uid: stat.uid,
      gid: stat.gid,
      modifiedAt: stat.mtime.toISOString(),
      fingerprint: fingerprint(stat),
      type: stat.isDirectory() ? 'directory' : stat.isFile() ? 'file' : 'other',
      linkTarget: link.isSymbolicLink() ? await fs.promises.readlink(await physicalPath(filePath, false)) : null
    };
  }

  async directorySize(value: unknown, signal: AbortSignal): Promise<DirectorySize> {
    const filePath = validPath(value);
    const directory = await physicalPath(filePath);
    const rootStat = await fs.promises.stat(directory);
    if (!rootStat.isDirectory()) throw Object.assign(new Error('Not a directory'), { code: 'ENOTDIR' });
    const pending = [directory];
    let size = 0;
    let entries = 0;
    let skipped = 0;
    const started = Date.now();
    while (pending.length) {
      const folder = pending.pop()!;
      let handle;
      try {
        handle = await fs.promises.opendir(folder);
      } catch {
        skipped++;
        continue;
      }
      try {
        for await (const item of handle) {
          if (signal.aborted) throw Object.assign(new Error('Calculation cancelled'), { code: 'ECANCELED' });
          if (++entries > 20000 || Date.now() - started > 10000)
            return { path: filePath, size, entries, skipped, partial: true };
          if (item.isSymbolicLink()) continue;
          const diskPath = path.join(folder, item.name);
          try {
            const stat = await fs.promises.lstat(diskPath);
            if (stat.dev !== rootStat.dev) {
              skipped++;
              continue;
            }
            if (stat.isDirectory()) pending.push(diskPath);
            else if (stat.isFile()) size += stat.size;
          } catch {
            skipped++;
          }
        }
      } finally {
        await handle.close().catch(() => {});
      }
    }
    return { path: filePath, size, entries, skipped, partial: skipped > 0 };
  }

  async upload(value: unknown, req: Readable, overwrite: boolean, expectedFingerprint?: string | null) {
    return this.locked(value, async () => {
      const filePath = validPath(value);
      const diskPath = await physicalPath(filePath, overwrite);
      const temporary = path.join(path.dirname(diskPath), `.ws-terminal-upload-${crypto.randomUUID()}`);
      let bytes = 0;
      const hash = overwrite ? crypto.createHash('sha256') : null;
      const counter = new Transform({
        transform: (chunk: Buffer, _encoding, callback) => {
          bytes += chunk.length;
          hash?.update(chunk);
          callback(
            bytes > this.config.maxTransferBytes
              ? Object.assign(new Error('Transfer size limit exceeded'), { code: 'EFBIG' })
              : null,
            chunk
          );
        }
      });
      try {
        await pipeline(req, counter, fs.createWriteStream(temporary, { flags: 'wx', mode: 0o600 }));
        if (hash) {
          const stat = await fs.promises.stat(diskPath);
          if (!stat.isFile()) throw Object.assign(new Error('Not a regular file'), { code: 'EISDIR' });
          if (!expectedFingerprint || fingerprint(stat) !== expectedFingerprint)
            throw Object.assign(new Error('File changed on disk'), { code: 'ESTALE' });
          if (stat.size > this.config.maxTransferBytes)
            throw Object.assign(new Error('Existing file exceeds backup limit'), { code: 'EFBIG' });
          const handle = await fs.promises.open(diskPath, 'r+');
          try {
            if (fingerprint(await handle.stat()) !== expectedFingerprint)
              throw Object.assign(new Error('File changed on disk'), { code: 'ESTALE' });
            await this.backup(filePath);
            await verifyTarget(filePath, stat);
            let position = 0;
            for await (const chunk of fs.createReadStream(temporary)) {
              let offset = 0;
              while (offset < chunk.length) {
                const result = await handle.write(chunk, offset, chunk.length - offset, position);
                if (!result.bytesWritten)
                  throw Object.assign(new Error('Upload write made no progress'), { code: 'EIO' });
                offset += result.bytesWritten;
                position += result.bytesWritten;
              }
            }
            await handle.truncate(position);
            await handle.sync();
            await verifyContents(filePath, handle, bytes, hash.digest('hex'));
          } finally {
            await handle.close();
          }
        } else {
          await fs.promises.link(temporary, diskPath);
        }
        return { path: filePath, size: bytes, operation: 'upload' as const };
      } finally {
        await fs.promises.unlink(temporary).catch(() => {});
      }
    });
  }

  async download(value: unknown, _req: IncomingMessage, res: ServerResponse) {
    const filePath = validPath(value);
    const handle = await fs.promises.open(await physicalPath(filePath), 'r');
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw Object.assign(new Error('Not a regular file'), { code: 'EISDIR' });
      if (stat.size > this.config.maxTransferBytes)
        throw Object.assign(new Error('Transfer size limit exceeded'), { code: 'EFBIG' });
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': stat.size,
        'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.posix.basename(filePath))}`
      });
      await pipeline(handle.createReadStream({ autoClose: false }), res);
      return { path: filePath, size: stat.size, operation: 'download' };
    } finally {
      await handle.close();
    }
  }

  async preview(value: unknown, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const filePath = validPath(value);
    const handle = await fs.promises.open(await physicalPath(filePath), 'r');
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw Object.assign(new Error('Not a regular file'), { code: 'EISDIR' });
      if (stat.size > Math.min(this.config.maxTransferBytes, this.config.maxPreviewBytes || 20971520))
        throw Object.assign(new Error('File exceeds preview limit; download it instead'), { code: 'EFBIG' });
      const header = Buffer.alloc(16);
      const { bytesRead } = await handle.read(header, 0, header.length, 0);
      const type = previewType(header.subarray(0, bytesRead));
      if (!type)
        throw Object.assign(new Error('Unsupported preview content; HTML and SVG are not rendered'), {
          code: 'EISBINARY'
        });
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': stat.size,
        'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.posix.basename(filePath))}`
      });
      if (req.method === 'HEAD') res.end();
      else await pipeline(handle.createReadStream({ start: 0, end: stat.size - 1, autoClose: false }), res);
    } finally {
      await handle.close();
    }
  }
}
