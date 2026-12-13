// WebSocket commands from the terminal and events from its PTY session.
export type TerminalCommand =
  | { type: 'input'; data: string }
  | { type: 'resize'; cols: number; rows: number }
  | { type: 'ack'; sequence: number }
  | { type: 'close' };

export type OutputMessage = { type: 'output'; data: string; sequence: number };
export type TerminalEvent =
  | OutputMessage
  | {
      type: 'ready';
      id: string;
      shell: string;
      cwd: string;
      startedAt: string;
      attachmentVersion: number;
      resumed: boolean;
    }
  | { type: 'cwd'; path: string }
  | { type: 'system'; data: string }
  | { type: 'exit'; code: number; signal?: number };
