import type { IncomingMessage, ServerResponse } from 'node:http';
import type { FileApiResults, FileQueries, FileBodies } from '../../shared/filesystem';
import { getClientAddress } from './auth';
import { invalidateDirectoryEntries } from './directory-reader';
import {
  createEntry,
  deleteEntry,
  directoryErrorMessage,
  listDirectory,
  readTextFile,
  renameEntry
} from './filesystem';
import { filesystemStatus, readJson, type ServerContext } from './http-request';
import { log } from './logger';
import { sendJson, sendStatus } from './static';

interface FileRequest extends Pick<ServerContext, 'config' | 'drafts' | 'fileService'> {
  req: IncomingMessage;
  res: ServerResponse;
  params: URLSearchParams;
  path: string | null;
  source: { remoteAddress: string; transport: 'http' };
}

type UploadReceipt = { path: string; size: number; operation: 'upload' };
type FileRoutes = {
  [K in keyof FileQueries as `GET /api/filesystem/${K}`]: FileApiResults[K];
} & {
  [K in keyof FileBodies as `POST /api/filesystem/${K}`]: FileApiResults[K];
} & {
  'GET /api/drafts': FileApiResults['draft-list'];
  'PUT /api/drafts': FileApiResults['draft-put'];
  'DELETE /api/drafts': FileApiResults['draft-delete'];
  'HEAD /api/filesystem/preview': void;
  'GET /api/filesystem/preview': void;
  'GET /api/filesystem/download': void;
  'GET /api/filesystem/backup-download': void;
  'POST /api/filesystem/upload': UploadReceipt;
};

function preview({ fileService, path, req, res }: FileRequest): Promise<void> {
  return fileService.preview(path, req, res);
}

// JSON routes return their payload. Stream routes own the response and return void.
const routes = {
  async 'GET /api/drafts'({ drafts, req }): Promise<FileApiResults['draft-list']> {
    return { items: await drafts.list(req.headers['x-draft-vault']) };
  },
  async 'PUT /api/drafts'({ drafts, req, config }): Promise<FileApiResults['draft-put']> {
    return drafts.put(req.headers['x-draft-vault'], await readJson(req, config.maxClientMessageBytes));
  },
  async 'DELETE /api/drafts'({ drafts, req, path }): Promise<FileApiResults['draft-delete']> {
    await drafts.remove(req.headers['x-draft-vault'], path, req.headers['x-draft-revision']);
    return { ok: true };
  },
  'HEAD /api/filesystem/preview': preview,
  'GET /api/filesystem/preview': preview,
  'GET /api/filesystem/list'({ path, config, params }): Promise<FileApiResults['list']> {
    return listDirectory(path, config.maxDirectoryEntries, params.get('hidden') === '1', {
      offset: params.get('offset') || 0,
      query: params.get('query') || '',
      revision: params.get('revision') || ''
    });
  },
  'GET /api/filesystem/stat'({ fileService, path }): Promise<FileApiResults['stat']> {
    return fileService.metadata(path);
  },
  async 'GET /api/filesystem/size'({ fileService, path, res }): Promise<FileApiResults['size']> {
    const controller = new AbortController();
    const abort = () => {
      if (!res.writableFinished) controller.abort();
    };
    res.once('close', abort);
    try {
      return await fileService.directorySize(path, controller.signal);
    } finally {
      res.removeListener('close', abort);
    }
  },
  async 'GET /api/filesystem/history'({ fileService, path }): Promise<FileApiResults['history']> {
    return { items: await fileService.backups(path) };
  },
  'GET /api/filesystem/backup'({ fileService, path, params }): Promise<FileApiResults['backup']> {
    return fileService.backupContent(path, params.get('id'));
  },
  async 'GET /api/filesystem/backup-download'({ fileService, path, params, res, source }): Promise<void> {
    const result = await fileService.downloadBackup(path, params.get('id'), res);
    log('filesystem.backup_download', { ...result, remoteAddress: source.remoteAddress });
  },
  async 'POST /api/filesystem/restore'({ fileService, req, source }): Promise<FileApiResults['restore']> {
    const body = await readJson(req);
    const result = await fileService.restore(body.path, body.id, body.expectedVersion);
    log('filesystem.restored', { path: result.path, size: result.size, ...source });
    return result;
  },
  async 'POST /api/filesystem/upload'({
    fileService,
    path,
    params,
    req,
    source,
    config
  }): Promise<UploadReceipt> {
    if (Number(req.headers['content-length']) > config.maxTransferBytes) {
      throw Object.assign(new Error('Transfer size limit exceeded'), { statusCode: 413 });
    }
    const result = await fileService.upload(
      path,
      req,
      params.get('overwrite') === '1',
      params.get('expectedFingerprint')
    );
    invalidateDirectoryEntries(result.path);
    log('filesystem.uploaded', { ...result, ...source });
    return result;
  },
  async 'GET /api/filesystem/download'({ fileService, path, req, res, source }): Promise<void> {
    const result = await fileService.download(path, req, res);
    log('filesystem.download', { ...result, remoteAddress: source.remoteAddress });
  },
  async 'POST /api/filesystem/read'({ req, config }): Promise<FileApiResults['read']> {
    const body = await readJson(req);
    return readTextFile(body.path, config.maxFileBytes);
  },
  async 'POST /api/filesystem/write'({ fileService, req, config, source }): Promise<FileApiResults['write']> {
    const body = await readJson(req, config.maxClientMessageBytes);
    const result = await fileService.write(body.path, body.content, body.expectedVersion);
    log('filesystem.file_saved', { path: result.path, size: result.size, ...source });
    return result;
  },
  async 'POST /api/filesystem/save-as'({
    fileService,
    req,
    config,
    source
  }): Promise<FileApiResults['save-as']> {
    const body = await readJson(req, config.maxClientMessageBytes);
    const result = await fileService.saveAs(body.path, body.content);
    invalidateDirectoryEntries(result.path);
    log('filesystem.saved_as', { path: result.path, size: result.size, ...source });
    return result;
  },
  async 'POST /api/filesystem/batch'({ fileService, req, source }): Promise<FileApiResults['batch']> {
    const result = await fileService.operations.batch(await readJson(req, 65536));
    for (const item of result.results) {
      if (!item.ok) continue;
      if (item.newPath) invalidateDirectoryEntries(item.newPath);
      if (result.operation === 'move') invalidateDirectoryEntries(item.path);
    }
    log('filesystem.batch', { operation: result.operation, results: result.results, ...source });
    return result;
  },
  async 'POST /api/filesystem/mutate'({ req, source }): Promise<FileApiResults['mutate']> {
    const { operation, path, name } = await readJson(req);
    if (typeof path !== 'string' || (name !== undefined && typeof name !== 'string')) {
      throw Object.assign(new Error('Invalid file operation'), { code: 'EINVAL' });
    }
    let result: FileApiResults['mutate'];
    switch (operation) {
      case 'create-file':
        result = await createEntry(path, name, 'file');
        break;
      case 'create-directory':
        result = await createEntry(path, name, 'directory');
        break;
      case 'rename':
        result = await renameEntry(path, name);
        break;
      case 'delete':
        result = await deleteEntry(path);
        break;
      default:
        throw Object.assign(new Error('Invalid file operation'), { code: 'EINVAL' });
    }
    log('filesystem.mutated', { ...result, ...source });
    return result;
  }
} satisfies { [K in keyof FileRoutes]: (request: FileRequest) => Promise<FileRoutes[K]> };

function isRoute(key: string): key is keyof typeof routes {
  return Object.hasOwn(routes, key);
}

function errorMessage(pathname: string, error: unknown): string {
  if (!(error instanceof Error)) return directoryErrorMessage(error);
  if ('statusCode' in error) return error.message;
  // Keep actionable validation messages, but avoid returning a physical storage path.
  if ('code' in error && !('syscall' in error)) {
    if (error.code === 'EFBIG') return error.message;
    if (pathname === '/api/drafts' && (error.code === 'EINVAL' || error.code === 'ESTALE'))
      return error.message;
    if (pathname.endsWith('/preview') && error.code === 'EISBINARY') return error.message;
  }
  return directoryErrorMessage(error);
}

// One concurrency budget for file operations, drafts, streams and terminal cwd checks.
export async function handleFilesystemApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  context: ServerContext
) {
  const { config, drafts, fileService, filesystemLimiter: limiter } = context;
  if (limiter.active >= limiter.maximum) return sendStatus(res, 429, 'Too many filesystem requests');
  const key = `${req.method} ${url.pathname}`;
  if (!isRoute(key)) return sendStatus(res, 405, 'Method not allowed');
  limiter.active++;
  try {
    const result = await routes[key]({
      config,
      drafts,
      fileService,
      req,
      res,
      params: url.searchParams,
      path: url.searchParams.get('path'),
      source: { remoteAddress: getClientAddress(req, config.trustProxy), transport: 'http' }
    });
    if (result !== undefined) sendJson(res, 200, result);
  } catch (error) {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    sendStatus(res, filesystemStatus(error), errorMessage(url.pathname, error));
  } finally {
    limiter.active--;
  }
}
