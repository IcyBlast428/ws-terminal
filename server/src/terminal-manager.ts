import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import type { IncomingMessage } from 'node:http';
import type WebSocket from 'ws';
import { spawn } from 'node-pty';
import type { Config } from './config';
import type { Logger } from './logger';
import { sanitizedEnvironment } from './env-file';
import { clamp, TerminalSession } from './terminal-session';

export { parseClientMessage } from './terminal-protocol';
export { terminateProcessGroup } from './terminal-session';

function resolveCwd(cwd: string) {
  try {
    if (cwd && fs.statSync(cwd).isDirectory()) {
      return cwd;
    }
  } catch {
    // Fall back to the service user's home directory.
  }
  return os.homedir() || process.cwd();
}

export class TerminalManager {
  private readonly sessions = new Map<string, TerminalSession>();

  constructor(
    private readonly config: Config,
    private readonly logger: Logger
  ) {}

  size() {
    return this.sessions.size;
  }
  canCreateSession() {
    return this.size() < this.config.maxSessions;
  }

  createSession(
    ws: WebSocket,
    requestUrl: URL,
    _req: IncomingMessage,
    remoteAddress: string,
    authSessionId: string | null = null,
    startCwd: string | null = null
  ) {
    const id = crypto.randomUUID();
    const cols = clamp(requestUrl.searchParams.get('cols'), this.config.defaultCols, 20, 500);
    const rows = clamp(requestUrl.searchParams.get('rows'), this.config.defaultRows, 5, 200);
    const requestedCwd = startCwd || this.config.cwd;
    if (startCwd && !this.config.hostMode && !fs.statSync(startCwd).isDirectory())
      throw Object.assign(new Error('Not a directory'), { code: 'ENOTDIR' });
    const cwd = this.config.hostMode ? requestedCwd : resolveCwd(requestedCwd);
    const shell = this.config.hostMode ? '/usr/bin/nsenter' : this.config.shell;
    const shellArgs = this.config.hostMode
      ? [
          '--target',
          '1',
          '--mount',
          '--uts',
          '--ipc',
          '--net',
          '--pid',
          '--no-fork',
          '--root',
          `--wd=/proc/1/root${requestedCwd}`,
          '--',
          this.config.shell,
          ...this.config.shellArgs
        ]
      : this.config.shellArgs;
    const term = spawn(shell, shellArgs, {
      name: 'xterm-256color',
      cols,
      rows,
      cwd: this.config.hostMode ? '/' : cwd,
      env: {
        ...sanitizedEnvironment(),
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
        WS_TERMINAL_SESSION: id
      }
    });

    const session = new TerminalSession(
      id,
      term,
      cwd,
      remoteAddress,
      authSessionId,
      this.config,
      this.logger,
      () => this.sessions.delete(id)
    );
    this.sessions.set(id, session);
    this.logger.log('terminal.connected', { sessionId: id, remoteAddress, pid: term.pid });
    session.attach(ws);
    return session;
  }

  ownedSession(id: string | null, authSessionId: string | null) {
    if (!id) return null;
    const session = this.sessions.get(id);
    return session && session.authSessionId === authSessionId ? session : null;
  }

  listSessions(authSessionId: string | null) {
    return [...this.sessions.values()]
      .filter((session) => session.authSessionId === authSessionId)
      .map((session) => ({
        id: session.id,
        pid: session.term.pid,
        cwd: session.cwd,
        attached: session.attached,
        attachmentVersion: session.attachmentVersion,
        remoteAddress: session.remoteAddress,
        startedAt: session.startedAt.toISOString(),
        reconnectExpiresAt: session.reconnectExpiresAt
          ? new Date(session.reconnectExpiresAt).toISOString()
          : null
      }));
  }

  closeByAuthSession(authSessionId: string, reason = 'login revoked') {
    if (!authSessionId) {
      return 0;
    }
    let closed = 0;
    for (const session of [...this.sessions.values()]) {
      if (session.authSessionId === authSessionId) {
        session.close(reason);
        closed += 1;
      }
    }
    return closed;
  }

  shutdown(reason = 'service shutdown') {
    for (const session of [...this.sessions.values()]) {
      session.close(reason);
    }
  }
}
