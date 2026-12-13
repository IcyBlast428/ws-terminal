import fs from 'node:fs';
import path from 'node:path';
import { parentPort } from 'node:worker_threads';
import { DirectoryCache } from './directory-cache';
import type { DirectoryJob, DirectoryReply } from './directory-reader';
import { errorCode } from './filesystem-context';

const port = parentPort;
if (!port) throw new Error('Missing directory worker port');

const cache = new DirectoryCache();
port.on('message', ({ id, request, invalidated }: DirectoryJob) => {
  let reply: DirectoryReply;
  try {
    const page = cache.list(request, invalidated);
    // The parent directory was resolved in the host filesystem. Never follow a file
    // replaced with a symlink between the listing and this optional metadata lookup.
    for (const entry of page.entries) {
      if (entry.type !== 'file') continue;
      try {
        const stat = fs.lstatSync(path.join(request.diskPath, entry.name));
        entry.size = stat.isFile() ? stat.size : null;
      } catch {
        entry.size = null;
      }
    }
    reply = { id, page };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Directory listing failed';
    reply = { id, error: { code: errorCode(error), message } };
  }
  port.postMessage(reply);
});
