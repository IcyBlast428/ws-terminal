import type { IncomingMessage } from 'node:http';
import type { Auth } from './auth';
import type { Config } from './config';
import type { DraftStore } from './draft-store';
import type { FileService } from './file-service';
import type { TerminalManager } from './terminal-manager';

export interface ServerContext {
  config: Config;
  auth: Auth;
  drafts: DraftStore;
  fileService: FileService;
  terminalManager: TerminalManager;
  filesystemLimiter: { active: number; maximum: number };
}

export function requestUrl(req: IncomingMessage) {
  return new URL(req.url ?? '/', `http://${req.headers.host || 'localhost'}`);
}

function sameHostOrigin(origin: string, host: string | undefined) {
  if (!origin || !host) {
    return true;
  }
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function originAllowed(req: IncomingMessage, config: Config) {
  const origin = req.headers.origin;
  return !origin || sameHostOrigin(origin, req.headers.host) || config.allowedOrigins.includes(origin);
}

function secureRequest(req: IncomingMessage, config: Config) {
  if (config.secureCookie === 'true') {
    return true;
  }
  if (config.secureCookie === 'false') {
    return false;
  }
  if ('encrypted' in req.socket && req.socket.encrypted) {
    return true;
  }
  return (
    config.trustProxy &&
    String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim() === 'https'
  );
}

export function sessionCookie(
  config: Config,
  req: IncomingMessage,
  name: string,
  value: string,
  maxAgeSeconds: number
) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`
  ];
  if (secureRequest(req, config)) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function readJson(req: IncomingMessage, maxBytes = 4096): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let length = 0;
    let failed = false;
    req.on('data', (chunk: Buffer) => {
      if (failed) {
        return;
      }
      length += chunk.length;
      if (length > maxBytes) {
        failed = true;
        reject(Object.assign(new Error('Request body too large'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (failed) {
        return;
      }
      try {
        const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Expected JSON object');
        resolve(body as Record<string, unknown>);
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { statusCode: 400 }));
      }
    });
    req.on('error', (err) => {
      if (!failed) {
        failed = true;
        reject(err);
      }
    });
  });
}

export function filesystemStatus(error: unknown) {
  if (!error || typeof error !== 'object') return 500;
  if ('statusCode' in error) {
    const status = error.statusCode;
    if (typeof status === 'number' && Number.isInteger(status) && status >= 400 && status < 600) return status;
  }
  if (!('code' in error)) return 500;
  switch (error.code) {
    case 'ENOENT':
      return 404;
    case 'EACCES':
    case 'EPERM':
    case 'EROFS':
      return 403;
    case 'ENOTDIR':
    case 'EINVAL':
    case 'ENAMETOOLONG':
      return 400;
    case 'EFBIG':
      return 413;
    case 'ESTALE':
    case 'EEXIST':
    case 'ENOTEMPTY':
    case 'EXDEV':
      return 409;
    case 'EISDIR':
    case 'EISBINARY':
    case 'EILSEQ':
      return 415;
    case 'ENOSPC':
    case 'EDQUOT':
      return 507;
    default:
      return 500;
  }
}
