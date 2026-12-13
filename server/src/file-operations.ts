import type { BatchItem, BatchResult, Operation } from '../../shared/filesystem';
import fs from 'node:fs/promises';
import path from 'node:path';
import { constants, type Stats } from 'node:fs';
import { fingerprint, moveExclusive } from './file-integrity';
import { errorCode, physicalPath } from './filesystem-context';
import { normalizeDirectoryPath, validateEntryName, deleteEntry } from './filesystem';
import type { Config } from './config';

interface BatchRequest {
  operation: Operation;
  paths: unknown[];
  destination?: unknown;
}

interface CopyBudget {
  started: number;
  entries: number;
  bytes: number;
}

interface CopyEntry {
  source: string;
  relative: string;
  stat: Stats;
}

const fail = (message: string, code = 'EINVAL') => Object.assign(new Error(message), { code });

function isBatchRequest(payload: object): payload is BatchRequest {
  if (!('operation' in payload) || !('paths' in payload)) return false;
  const { operation, paths } = payload;
  return (
    (operation === 'copy' || operation === 'move' || operation === 'duplicate' || operation === 'delete') &&
    Array.isArray(paths) &&
    paths.length > 0 &&
    paths.length <= 100
  );
}

async function directoryIdentity(value: string) {
  const handle = await fs.open(value, constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    return { path: await fs.readlink(`/proc/self/fd/${handle.fd}`), stat: await handle.stat() };
  } finally {
    await handle.close();
  }
}

function valid(value: unknown): string {
  const result = normalizeDirectoryPath(value);
  if (!result || result === '/') throw fail('The filesystem root cannot be copied, moved or deleted');
  return result.replace(/\/+$/, '');
}

export class FileOperations {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(readonly config: Pick<Config, 'maxCopyEntries' | 'maxTransferBytes'>) {}

  batch(payload: unknown): Promise<BatchResult> {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload))
      return Promise.reject(fail('Invalid file operation'));
    if (!isBatchRequest(payload)) return Promise.reject(fail('Select between 1 and 100 entries'));
    const operation = this.queue.catch(() => {}).then(() => this.perform(payload));
    this.queue = operation;
    return operation;
  }

  private async perform({ operation, paths, destination }: BatchRequest): Promise<BatchResult> {
    const selected = [...new Set(paths.map(valid))];
    const sources = selected.filter(
      (value) => !selected.some((parent) => parent !== value && value.startsWith(`${parent}/`))
    );
    let targetDirectory: string | null = null;
    if (operation === 'copy' || operation === 'move') {
      targetDirectory = normalizeDirectoryPath(destination);
      if (!targetDirectory || !(await fs.stat(await physicalPath(targetDirectory))).isDirectory())
        throw fail('Destination is not a directory', 'ENOTDIR');
    }
    const results: BatchItem[] = [];
    const budget = { started: Date.now(), entries: 0, bytes: 0 };
    for (const source of sources) {
      try {
        if (operation === 'delete') {
          await deleteEntry(source);
          results.push({ path: source, ok: true });
          continue;
        }
        const diskSource = await physicalPath(source, false);
        const parent = operation === 'duplicate' ? path.posix.dirname(source) : targetDirectory;
        if (!parent) throw fail('Destination is not a directory', 'ENOTDIR');
        const diskParent = await physicalPath(parent);
        const sourceStat = await fs.lstat(diskSource);
        if (sourceStat.isDirectory()) {
          // procfs magic links must be resolved by the kernel, not in the container root.
          const realSource = await directoryIdentity(diskSource);
          const realParent = await directoryIdentity(diskParent);
          if (
            (realParent.stat.dev === realSource.stat.dev && realParent.stat.ino === realSource.stat.ino) ||
            realParent.path.startsWith(`${realSource.path}/`)
          )
            throw fail('Cannot copy or move a directory into itself');
        }
        let name = path.posix.basename(source);
        if (operation === 'duplicate') name = await this.copyName(diskParent, name, sourceStat.isDirectory());
        const target = path.posix.join(parent, name);
        const diskTarget = path.join(diskParent, name);
        if (
          await fs.lstat(diskTarget).then(
            () => true,
            (error) => {
              if (errorCode(error) !== 'ENOENT') throw error;
              return false;
            }
          )
        )
          throw fail('Destination already exists; nothing was overwritten', 'EEXIST');
        if (operation === 'move') await moveExclusive(diskSource, diskTarget);
        else await this.copy(diskSource, diskTarget, budget);
        results.push({ path: source, newPath: target, ok: true });
      } catch (error) {
        results.push({
          path: source,
          ok: false,
          error: error instanceof Error ? error.message : 'File operation failed',
          code: errorCode(error)
        });
      }
    }
    return { operation, results };
  }

  private async copyName(parent: string, name: string, directory: boolean): Promise<string> {
    const extension = directory ? '' : path.extname(name);
    const stem = extension ? name.slice(0, -extension.length) : name;
    for (let index = 1; index <= 1000; index++) {
      const candidate = `${stem} copy${index === 1 ? '' : ` ${index}`}${extension}`;
      validateEntryName(candidate);
      try {
        await fs.lstat(path.join(parent, candidate));
      } catch (error) {
        if (errorCode(error) === 'ENOENT') return candidate;
        throw error;
      }
    }
    throw fail('Too many duplicate names', 'EEXIST');
  }

  private async copy(source: string, target: string, budget: CopyBudget): Promise<void> {
    const maximum = this.config.maxCopyEntries || 10000;
    const maxBytes = this.config.maxTransferBytes;
    const started = budget.started;
    const entries: CopyEntry[] = [];
    const pending = [{ source, relative: '' }];
    const rootDevice = (await fs.lstat(source)).dev;
    const destinationParent = await fs.stat(path.dirname(target));
    while (pending.length) {
      if (++budget.entries > maximum || Date.now() - started > 30000)
        throw fail('Copy scan limit exceeded', 'EFBIG');
      const item = pending.pop()!;
      const stat = await fs.lstat(item.source);
      if (stat.isDirectory() && stat.dev === destinationParent.dev && stat.ino === destinationParent.ino)
        throw fail('Cannot copy a directory into itself through an alias');
      if (stat.dev !== rootDevice) throw fail('Copy does not traverse mounted filesystems', 'EXDEV');
      if (!stat.isFile() && !stat.isDirectory() && !stat.isSymbolicLink())
        throw fail('Special files cannot be copied');
      if (stat.isFile() && (budget.bytes += stat.size) > maxBytes)
        throw fail('Copy exceeds the transfer size limit', 'EFBIG');
      entries.push({ ...item, stat });
      if (stat.isDirectory()) {
        const directory = await fs.opendir(item.source);
        for await (const child of directory) {
          if (entries.length + pending.length >= maximum) throw fail('Copy entry limit exceeded', 'EFBIG');
          pending.push({
            source: path.join(item.source, child.name),
            relative: path.join(item.relative, child.name)
          });
        }
      }
    }
    const temporary = await fs.mkdtemp(path.join(path.dirname(target), '.ws-terminal-copy-'));
    const staged = path.join(temporary, 'entry');
    try {
      for (const item of entries) {
        if (Date.now() - started > 30000) throw fail('Copy time limit exceeded', 'EFBIG');
        if (fingerprint(await fs.lstat(item.source)) !== fingerprint(item.stat))
          throw fail('Source changed during copy', 'ESTALE');
        const output = path.join(staged, item.relative);
        if (item.stat.isDirectory()) await fs.mkdir(output, { mode: 0o700 });
        else if (item.stat.isSymbolicLink()) await fs.symlink(await fs.readlink(item.source), output);
        else {
          const input = await fs.open(item.source, constants.O_RDONLY | constants.O_NOFOLLOW);
          let destination: fs.FileHandle | undefined;
          try {
            destination = await fs.open(output, 'wx', 0o600);
            if (fingerprint(await input.stat()) !== fingerprint(item.stat))
              throw fail('Source changed during copy', 'ESTALE');
            const buffer = Buffer.alloc(65536);
            let position = 0;
            while (position < item.stat.size) {
              const { bytesRead } = await input.read(
                buffer,
                0,
                Math.min(buffer.length, item.stat.size - position),
                position
              );
              if (!bytesRead) throw fail('Source changed during copy', 'ESTALE');
              let offset = 0;
              while (offset < bytesRead) {
                const written = await destination.write(buffer, offset, bytesRead - offset, position + offset);
                if (!written.bytesWritten) throw fail('Copy write failed', 'EIO');
                offset += written.bytesWritten;
              }
              position += bytesRead;
              if (Date.now() - started > 30000) throw fail('Copy time limit exceeded', 'EFBIG');
            }
            if (fingerprint(await input.stat()) !== fingerprint(item.stat))
              throw fail('Source changed during copy', 'ESTALE');
            await destination.sync();
            await destination.chmod(item.stat.mode & 0o777);
          } finally {
            await input.close();
            await destination?.close();
          }
        }
      }
      for (const item of entries.slice().reverse())
        if (item.stat.isDirectory()) await fs.chmod(path.join(staged, item.relative), item.stat.mode & 0o777);
      await moveExclusive(staged, target);
    } finally {
      // This private staging directory is created by us and never contains followed links.
      await fs.rm(temporary, { recursive: true, force: true });
    }
  }
}
