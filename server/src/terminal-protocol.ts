import type { RawData } from 'ws';
import type { TerminalCommand } from '../../shared/terminal';

export function parseClientMessage(
  raw: RawData | string,
  maxBytes: number
): TerminalCommand | { error: string } | null {
  const data = Array.isArray(raw) ? Buffer.concat(raw) : raw instanceof ArrayBuffer ? Buffer.from(raw) : raw;
  if (!data || Buffer.byteLength(data) > maxBytes) return { error: 'input too large' };
  try {
    const message: unknown = JSON.parse(data.toString());
    if (!message || typeof message !== 'object' || !('type' in message)) return null;
    switch (message.type) {
      case 'input':
        if ('data' in message && typeof message.data === 'string') return { type: 'input', data: message.data };
        break;
      case 'resize':
        if (
          'cols' in message &&
          typeof message.cols === 'number' &&
          'rows' in message &&
          typeof message.rows === 'number'
        ) {
          return { type: 'resize', cols: message.cols, rows: message.rows };
        }
        break;
      case 'ack':
        if (
          'sequence' in message &&
          typeof message.sequence === 'number' &&
          Number.isSafeInteger(message.sequence)
        ) {
          return { type: 'ack', sequence: message.sequence };
        }
        break;
      case 'close':
        return { type: 'close' };
    }
  } catch {
    // Malformed and unsupported messages do not affect the session.
  }
  return null;
}
