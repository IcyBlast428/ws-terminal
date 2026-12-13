import { STATUS_CODES, type Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { getClientAddress } from './auth';
import { filesystemStatus, originAllowed, requestUrl, type ServerContext } from './http-request';
import * as logger from './logger';

function rejectUpgrade(socket: Duplex, statusCode: number, message: string) {
  const reason = STATUS_CODES[statusCode] || 'Error';
  const body = JSON.stringify({ error: message });
  socket.end(
    [
      `HTTP/1.1 ${statusCode} ${reason}`,
      'Connection: close',
      'Content-Type: application/json; charset=utf-8',
      `Content-Length: ${Buffer.byteLength(body)}`,
      '',
      body
    ].join('\r\n')
  );
}

export function registerTerminalSockets(server: Server, context: ServerContext) {
  const { config, auth, terminalManager, fileService, filesystemLimiter } = context;
  const awaitingPong = new WeakSet<WebSocket>();
  const wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: config.maxTerminalMessageBytes
  });

  server.on('upgrade', async (req, socket, head) => {
    let url: URL;
    try {
      url = requestUrl(req);
    } catch {
      rejectUpgrade(socket, 400, 'Invalid URL');
      return;
    }

    if (url.pathname !== '/ws/terminal') {
      rejectUpgrade(socket, 404, 'Not found');
      return;
    }
    if (!originAllowed(req, config)) {
      rejectUpgrade(socket, 403, 'Origin not allowed');
      return;
    }
    const authSessionId = auth.getSessionId(req);
    if (config.auth.required && !authSessionId) {
      rejectUpgrade(socket, 401, 'Unauthorized');
      return;
    }
    const resumeId = url.searchParams.get('session');
    if (resumeId) {
      const terminal = terminalManager.ownedSession(resumeId, authSessionId);
      if (!terminal) {
        rejectUpgrade(socket, 404, 'Terminal session expired');
        return;
      }
      // Legacy clients can resume detached sessions, but cannot take over a live socket.
      const version = url.searchParams.get('attachmentVersion');
      if (version === null ? terminal.attached : version !== String(terminal.attachmentVersion)) {
        rejectUpgrade(socket, 409, 'Terminal attachment changed');
        return;
      }
    }
    if (!resumeId && !terminalManager.canCreateSession()) {
      rejectUpgrade(socket, 429, 'Too many sessions');
      return;
    }

    let cwd: string | null = null;
    if (!resumeId && url.searchParams.has('cwd')) {
      if (filesystemLimiter.active >= filesystemLimiter.maximum) {
        rejectUpgrade(socket, 429, 'Too many filesystem requests');
        return;
      }
      filesystemLimiter.active++;
      const onError = () => {};
      socket.on('error', onError);
      try {
        const directory = await fileService.metadata(url.searchParams.get('cwd'));
        if (directory.type !== 'directory')
          throw Object.assign(new Error('Not a directory'), { code: 'ENOTDIR' });
        cwd = directory.path;
      } catch (error) {
        if (!socket.destroyed)
          rejectUpgrade(socket, filesystemStatus(error), 'Invalid terminal working directory');
        return;
      } finally {
        filesystemLimiter.active--;
        socket.removeListener('error', onError);
      }
    }
    if (socket.destroyed) return;
    if (config.auth.required && auth.getSessionId(req) !== authSessionId) {
      rejectUpgrade(socket, 401, 'Unauthorized');
      return;
    }
    if (!resumeId && !terminalManager.canCreateSession()) {
      rejectUpgrade(socket, 429, 'Too many sessions');
      return;
    }
    // Validate before the handshake so the first input frame cannot arrive before PTY listeners.
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('pong', () => awaitingPong.delete(ws));
      try {
        if (resumeId) {
          const terminal = terminalManager.ownedSession(resumeId, authSessionId);
          if (!terminal) {
            ws.close(1000, 'terminal session expired');
            return;
          }
          const after = Math.max(0, Number(url.searchParams.get('after')) || 0);
          terminal.attach(ws, after, true);
        } else {
          if (ws.readyState !== 1) return;
          terminalManager.createSession(
            ws,
            url,
            req,
            getClientAddress(req, config.trustProxy),
            authSessionId,
            cwd
          );
        }
      } catch (err) {
        logger.error('terminal.spawn_failed', err, { remoteAddress: getClientAddress(req, config.trustProxy) });
        ws.close(1011, 'Failed to start shell');
      }
    });
  });

  return {
    heartbeat() {
      for (const ws of wss.clients) {
        if (awaitingPong.has(ws)) {
          ws.terminate();
          continue;
        }
        awaitingPong.add(ws);
        ws.ping();
      }
    },
    close() {
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    }
  };
}
