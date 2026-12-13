import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { DirectoryPage } from '../../shared/filesystem';
import type { DirectoryRequest } from './directory-cache';

export interface DirectoryJob {
  id: number;
  request: DirectoryRequest;
  invalidated: Set<string> | null;
}

export type DirectoryReply =
  | { id: number; page: DirectoryPage }
  | { id: number; error: { code: string; message: string } };

interface Pending {
  resolve: (page: DirectoryPage) => void;
  reject: (error: Error) => void;
}

let worker: Worker | undefined;
let sequence = 0;
const pending = new Map<number, Pending>();
const maxPending = 16;
let invalidated: Set<string> | null = new Set();

// Merge writes until the next read instead of letting a burst of mutations fill the
// worker queue. null means drop the entire cache, including every query variant.
export function invalidateDirectoryEntries(...changedPaths: string[]) {
  if (!worker || !invalidated) return;
  for (const changed of changedPaths) {
    invalidated.add(path.posix.dirname(changed));
    if (invalidated.size > 64) {
      invalidated = null;
      return;
    }
  }
}

function startWorker() {
  const thread = new Worker(path.join(__dirname, 'directory-worker.js'), {
    resourceLimits: { maxOldGenerationSizeMb: 192, maxYoungGenerationSizeMb: 32 }
  });
  function unavailable() {
    if (worker !== thread) return;
    worker = undefined;
    for (const job of pending.values()) {
      job.reject(Object.assign(new Error('Directory reader unavailable'), { statusCode: 503 }));
    }
    pending.clear();
  }
  thread.on('error', unavailable);
  thread.on('exit', unavailable);
  thread.on('message', (reply: DirectoryReply) => {
    const job = pending.get(reply.id);
    if (!job || worker !== thread) return;
    pending.delete(reply.id);
    if (!pending.size) thread.unref();
    if ('error' in reply) job.reject(Object.assign(new Error(reply.error.message), { code: reply.error.code }));
    else job.resolve(reply.page);
  });
  thread.unref();
  return thread;
}

export async function readDirectoryPage(request: DirectoryRequest): Promise<DirectoryPage> {
  if (pending.size >= maxPending)
    throw Object.assign(new Error('Too many directory requests'), { statusCode: 429 });
  const thread = (worker ??= startWorker());
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    thread.postMessage({ id, request, invalidated } satisfies DirectoryJob);
    invalidated = new Set();
    pending.set(id, { resolve, reject });
    thread.ref();
  });
}
