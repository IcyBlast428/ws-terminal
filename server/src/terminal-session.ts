import type { IPty } from 'node-pty';
import type WebSocket from 'ws';
import type { RawData } from 'ws';
import type { Config } from './config';
import type { Logger } from './logger';
import { readProcessCwd } from './filesystem';
import type { TerminalEvent } from '../../shared/terminal';
import { parseClientMessage } from './terminal-protocol';
import { TerminalOutput } from './terminal-output';

export function terminateProcessGroup(term: IPty) {
  if (process.platform !== 'win32' && Number.isInteger(term.pid)) {
    try {
      process.kill(-term.pid, 'SIGHUP');
      return;
    } catch {
      // Fall back to node-pty's direct child termination.
    }
  }
  try {
    term.kill('SIGHUP');
  } catch {
    /* PTY already exited. */
  }
}

export function clamp(value: string | number | null, fallback: number, min: number, max: number) {
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) ? Math.min(Math.max(parsed, min), max) : fallback;
}

export class TerminalSession {
  readonly startedAt = new Date();
  ws: WebSocket | null = null;
  attachmentVersion = 0;
  reconnectExpiresAt: number | null = null;
  private closed = false;
  private readonly output: TerminalOutput;
  private readonly lifetimeTimer: NodeJS.Timeout;
  private idleTimer?: NodeJS.Timeout;
  private idleExpiresAt = Infinity;
  private disconnectTimer?: NodeJS.Timeout;
  private cwdSyncTimer?: NodeJS.Timeout;
  private cwdSyncInFlight = false;
  private cwdSyncPending = false;

  constructor(
    readonly id: string,
    readonly term: IPty,
    public cwd: string,
    readonly remoteAddress: string,
    readonly authSessionId: string | null,
    private readonly config: Config,
    private readonly logger: Logger,
    private readonly onClosed: () => void
  ) {
    this.output = new TerminalOutput(
      config,
      term,
      () => this.ws,
      (message) => this.send(message)
    );
    this.lifetimeTimer = setTimeout(() => {
      this.send({ type: 'system', data: '\r\n[ws-terminal] maximum session duration reached.\r\n' });
      this.close('maximum duration');
    }, config.maxSessionDurationMs);
    this.lifetimeTimer.unref();
    this.refreshIdleTimer();

    term.onData((data) => {
      if (this.closed) return;
      this.output.write(data);
      this.scheduleCwdSync();
    });
    term.onExit(({ exitCode, signal }) => {
      this.send({ type: 'exit', code: exitCode, signal });
      logger.log('terminal.process_exit', { sessionId: id, exitCode, signal });
      this.close('process exited');
    });
  }

  get attached() {
    return this.ws !== null;
  }

  attach(socket: WebSocket, after = 0, resumed = false) {
    if (this.closed) return false;
    const previous = this.ws;
    this.ws = socket;
    this.attachmentVersion++;
    if (previous && previous !== socket) previous.close(1000, 'session attached elsewhere');
    this.reconnectExpiresAt = null;
    clearTimeout(this.disconnectTimer);
    socket.on('message', (raw) => {
      if (!this.closed && this.ws === socket) this.onMessage(raw);
    });
    socket.on('close', () => {
      if (!this.closed && this.ws === socket) this.detach();
    });
    socket.on('error', (err) => {
      this.logger.error('terminal.socket_error', err, { sessionId: this.id });
      socket.terminate();
    });
    this.send({
      type: 'ready',
      id: this.id,
      attachmentVersion: this.attachmentVersion,
      shell: this.config.shell,
      cwd: this.cwd,
      startedAt: this.startedAt.toISOString(),
      resumed
    });
    if (resumed) {
      this.output.resumeAfter(after);
      this.logger.log('terminal.resumed', { sessionId: this.id, remoteAddress: this.remoteAddress });
    }
    this.send({ type: 'cwd', path: this.cwd });
    return true;
  }

  close(reason = 'closed') {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.idleTimer);
    clearTimeout(this.lifetimeTimer);
    clearTimeout(this.cwdSyncTimer);
    clearTimeout(this.disconnectTimer);
    this.output.detach(true);
    this.onClosed();
    terminateProcessGroup(this.term);
    const socket = this.ws;
    this.ws = null;
    if (socket && socket.readyState < 2) {
      try {
        socket.close(1000, reason.slice(0, 123));
      } catch {
        socket.terminate();
      }
    }
    this.logger.log('terminal.disconnected', {
      sessionId: this.id,
      remoteAddress: this.remoteAddress,
      reason,
      durationSeconds: Math.round((Date.now() - this.startedAt.getTime()) / 1000)
    });
  }

  private detach() {
    this.ws = null;
    this.reconnectExpiresAt = Math.min(
      Date.now() + this.config.reconnectGraceMs,
      this.startedAt.getTime() + this.config.maxSessionDurationMs,
      this.idleExpiresAt
    );
    this.output.detach();
    this.disconnectTimer = setTimeout(
      () => this.close('reconnect grace expired'),
      this.config.reconnectGraceMs
    );
    this.disconnectTimer.unref();
    this.logger.log('terminal.detached', {
      sessionId: this.id,
      pid: this.term.pid,
      graceSeconds: this.config.reconnectGraceMs / 1000
    });
  }

  private onMessage(raw: RawData) {
    const message = parseClientMessage(raw, this.config.maxTerminalMessageBytes);
    if (!message) return;
    if ('error' in message) {
      this.close(message.error);
      return;
    }
    switch (message.type) {
      case 'close':
        this.close('client closed terminal');
        break;
      case 'input':
        if (Buffer.byteLength(message.data) > this.config.maxInputBytes) {
          this.send({ type: 'system', data: '\r\n[ws-terminal] Input too large. Nothing was sent.\r\n' });
          return;
        }
        this.refreshIdleTimer();
        try {
          this.term.write(message.data);
          if (/[\r\n]/.test(message.data)) this.scheduleCwdSync(120);
        } catch (err) {
          this.logger.error('terminal.write_failed', err, { sessionId: this.id });
          this.close('PTY write failed');
        }
        break;
      case 'ack':
        this.output.acknowledge(message.sequence);
        break;
      case 'resize':
        try {
          this.term.resize(
            clamp(message.cols, this.term.cols, 20, 500),
            clamp(message.rows, this.term.rows, 5, 200)
          );
        } catch {
          // Ignore resize races while the PTY is exiting.
        }
    }
  }

  private send(message: TerminalEvent) {
    if (this.ws?.readyState !== 1) return false;
    try {
      this.ws.send(JSON.stringify(message));
      return true;
    } catch (err) {
      this.logger.error('terminal.send_failed', err, { sessionId: this.id });
      return false;
    }
  }

  private refreshIdleTimer() {
    clearTimeout(this.idleTimer);
    this.idleExpiresAt = Date.now() + this.config.idleTimeoutMs;
    this.idleTimer = setTimeout(() => {
      this.send({ type: 'system', data: '\r\n[ws-terminal] idle timeout, closing session.\r\n' });
      this.close('idle timeout');
    }, this.config.idleTimeoutMs);
    this.idleTimer.unref();
  }

  private scheduleCwdSync(delay = 80) {
    clearTimeout(this.cwdSyncTimer);
    this.cwdSyncTimer = setTimeout(() => this.syncCwd(), delay);
    this.cwdSyncTimer.unref();
  }

  private async syncCwd() {
    if (this.closed) return;
    if (this.cwdSyncInFlight) {
      this.cwdSyncPending = true;
      return;
    }
    this.cwdSyncInFlight = true;
    const next = await readProcessCwd(this.term.pid, this.cwd);
    this.cwdSyncInFlight = false;
    if (this.closed) return;
    if (next !== this.cwd) {
      this.cwd = next;
      this.send({ type: 'cwd', path: this.cwd });
    }
    if (this.cwdSyncPending) {
      this.cwdSyncPending = false;
      this.scheduleCwdSync(0);
    }
  }
}
