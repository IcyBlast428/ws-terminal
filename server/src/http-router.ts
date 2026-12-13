import type { IncomingMessage, ServerResponse } from 'node:http';
import { getClientAddress } from './auth';
import { handleFilesystemApi } from './filesystem-api';
import { originAllowed, readJson, requestUrl, sessionCookie, type ServerContext } from './http-request';
import * as logger from './logger';
import { applySecurityHeaders, createStaticHandler, send, sendJson, sendStatus } from './static';

async function login(req: IncomingMessage, res: ServerResponse, { config, auth }: ServerContext) {
  try {
    const payload = await readJson(req);
    const remoteAddress = getClientAddress(req, config.trustProxy);
    const result = auth.login(payload.token, remoteAddress);
    if (!result.ok) {
      logger.log('auth.login_failed', { remoteAddress, rateLimited: result.rateLimited });
      const retryAfter = Math.max(1, Math.ceil(result.retryAfterMs / 1000));
      sendJson(
        res,
        result.rateLimited ? 429 : 401,
        { ok: false },
        result.rateLimited ? { 'Retry-After': retryAfter } : {}
      );
      return;
    }
    logger.log('auth.login_succeeded', { remoteAddress });
    send(res, 204, '', {
      'Set-Cookie': sessionCookie(
        config,
        req,
        auth.cookieName,
        result.sessionId,
        config.auth.sessionTtlMs / 1000
      )
    });
  } catch (err) {
    const tooLarge = err instanceof Error && 'statusCode' in err && err.statusCode === 413;
    sendStatus(res, tooLarge ? 413 : 400, tooLarge ? 'Request body too large' : 'Invalid login request');
  }
}

function terminalApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  { auth, terminalManager }: ServerContext
) {
  const owner = auth.getSessionId(req);
  if (req.method === 'GET') {
    if (url.pathname === '/api/audit') return sendJson(res, 200, { items: logger.recent() });
    return sendJson(res, 200, { sessions: terminalManager.listSessions(owner) });
  }
  if (url.pathname === '/api/terminals' && req.method === 'DELETE') {
    const terminal = terminalManager.ownedSession(url.searchParams.get('id'), owner);
    if (!terminal) return sendStatus(res, 404, 'Terminal session expired');
    // A legacy tab may send an unconditional DELETE when its socket is replaced.
    const version = url.searchParams.get('attachmentVersion') ?? '1';
    if (version !== String(terminal.attachmentVersion))
      return sendStatus(res, 409, '终端连接已变化，请刷新会话列表');
    terminal.close('closed by session manager');
    return sendJson(res, 200, { ok: true });
  }
  sendStatus(res, 405, 'Method not allowed');
}

export function createHttpHandler(context: ServerContext) {
  const { config, terminalManager, auth } = context;
  const handleStatic = createStaticHandler(config, terminalManager, auth);
  return async (req: IncomingMessage, res: ServerResponse) => {
    applySecurityHeaders(res);
    let url: URL;
    try {
      url = requestUrl(req);
    } catch {
      return sendStatus(res, 400, 'Invalid URL');
    }

    try {
      const path = url.pathname;
      if (req.method === 'POST' && (path === '/api/login' || path === '/api/logout')) {
        if (!originAllowed(req, config)) return sendStatus(res, 403, 'Origin not allowed');
        if (path === '/api/login') return await login(req, res, context);
        auth.logout(req);
        return send(res, 204, '', { 'Set-Cookie': sessionCookie(config, req, auth.cookieName, '', 0) });
      }
      const files = path === '/api/drafts' || path.startsWith('/api/filesystem/');
      if (files || path === '/api/terminals' || path === '/api/audit') {
        if (!auth.verifyRequest(req)) return sendStatus(res, 401, 'Unauthorized');
        if (!originAllowed(req, config)) return sendStatus(res, 403, 'Origin not allowed');
        if (files) return await handleFilesystemApi(req, res, url, context);
        return terminalApi(req, res, url, context);
      }
      handleStatic(req, res, url);
    } catch (err) {
      logger.error('http.request_failed', err, { path: url.pathname });
      if (!res.headersSent) sendStatus(res, 500, 'Internal server error');
      else res.destroy();
    }
  };
}
