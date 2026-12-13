import type { IPty } from 'node-pty';
import type WebSocket from 'ws';
import type { Config } from './config';
import type { OutputMessage, TerminalEvent } from '../../shared/terminal';

type Frame = { message: OutputMessage; bytes: number };

/** The replay window belongs to the PTY. Each socket starts with a fresh ACK window. */
export class TerminalOutput {
  private readonly replay: Frame[] = [];
  private replayBytes = 0;
  private sequence = 0;
  private readonly pending = new Map<number, number>();
  private unacknowledgedBytes = 0;
  private outbound: Frame[] = [];
  private nextOutput = 0;
  private drainTimer?: NodeJS.Timeout;

  constructor(
    private readonly config: Config,
    private readonly term: IPty,
    private readonly currentSocket: () => WebSocket | null,
    private readonly send: (message: TerminalEvent) => boolean
  ) {}

  write(data: string) {
    const bytes = Buffer.byteLength(data);
    const frame: Frame = { message: { type: 'output', data, sequence: ++this.sequence }, bytes };
    this.replay.push(frame);
    this.replayBytes += bytes;
    while (this.replayBytes > this.config.replayBytes && this.replay.length > 1) {
      this.replayBytes -= this.replay.shift()!.bytes;
    }
    if (this.currentSocket()?.readyState === 1) {
      this.outbound.push(frame);
      this.flush();
    }
  }

  resumeAfter(after: number) {
    this.resetWindow();
    if (this.replay.length && after < this.replay[0].message.sequence - 1) {
      this.send({
        type: 'system',
        data: '\r\n[ws-terminal] Older disconnected output exceeded the replay limit.\r\n'
      });
    }
    this.outbound = this.replay.filter((frame) => frame.message.sequence > after);
    this.flush();
  }

  acknowledge(through: number) {
    for (const [sequence, bytes] of this.pending) {
      if (sequence > through) break;
      this.pending.delete(sequence);
      this.unacknowledgedBytes -= bytes;
    }
    if (this.drainTimer) this.flush();
  }

  detach(closing = false) {
    this.resetWindow();
    if (this.drainTimer) this.stopDrain(!closing);
  }

  private resetWindow() {
    this.pending.clear();
    this.unacknowledgedBytes = 0;
    this.outbound.length = 0;
    this.nextOutput = 0;
  }

  private stopDrain(resume: boolean) {
    clearInterval(this.drainTimer);
    this.drainTimer = undefined;
    if (resume) this.term.resume();
  }

  // Replay and live output share one ordered queue and the same render-ACK window.
  private flush() {
    const ws = this.currentSocket();
    if (!ws || ws.readyState !== 1) return;
    const { wsLowWaterBytes: low, wsHighWaterBytes: high } = this.config;
    if (this.drainTimer && (ws.bufferedAmount > low || this.unacknowledgedBytes > low)) return;
    while (this.nextOutput < this.outbound.length && ws.bufferedAmount < high) {
      const { message, bytes } = this.outbound[this.nextOutput];
      // Allow one large PTY frame through an empty window to avoid deadlock.
      if (this.unacknowledgedBytes && this.unacknowledgedBytes + bytes > high) break;
      if (!this.send(message)) {
        ws.terminate();
        return;
      }
      this.nextOutput++;
      this.pending.set(message.sequence, bytes);
      this.unacknowledgedBytes += bytes;
    }
    if (this.nextOutput === this.outbound.length) {
      this.outbound.length = 0;
      this.nextOutput = 0;
      if (ws.bufferedAmount < high && this.unacknowledgedBytes < high) {
        if (this.drainTimer) this.stopDrain(true);
        return;
      }
    }
    if (!this.drainTimer) {
      this.term.pause();
      // Socket buffers may drain without another ACK.
      this.drainTimer = setInterval(() => this.flush(), 50);
      this.drainTimer.unref();
    }
  }
}
