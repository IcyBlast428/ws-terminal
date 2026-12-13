import type { Backup, DirectorySize, FileMetadata, TextFile } from '../../shared/filesystem';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';

import type { Config } from './config';
import { BackupStore } from './backup-store';
import { FileOperations } from './file-operations';
import { fingerprint, verifyTarget, verifyContents } from './file-integrity';
import { physicalPath } from './filesystem-context';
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
  private readonly history: BackupStore;

  constructor(private readonly config: FileConfig) {
    this.operations = new FileOperations(config);
    this.history = new BackupStore(config);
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

  reconcileBackups(): Promise<void> {
    return this.history.reconcile();
  }

  async backups(value: unknown): Promise<Backup[]> {
    return this.history.list(validPath(value));
  }

  async backup(value: string, buffer?: Buffer): Promise<void> {
    return this.history.create(validPath(value), buffer);
  }

  async backupContent(value: unknown, id: unknown) {
    return this.history.content(validPath(value), id);
  }

  async downloadBackup(value: unknown, id: unknown, res: ServerResponse) {
    return this.history.download(validPath(value), id, res);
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
