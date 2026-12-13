import type { Terminal } from '@xterm/xterm';
import { api } from './http.js';
import type { TerminalTab } from './types.js';

export function endTerminalSession(id: string, attachmentVersion: number | undefined) {
  const params = new URLSearchParams({ id });
  if (attachmentVersion) params.set('attachmentVersion', String(attachmentVersion));
  return api(`/api/terminals?${params}`, { method: 'DELETE' });
}

export function terminalUrl(term: Terminal, terminal: TerminalTab) {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = new URL(`${protocol}//${window.location.host}/ws/terminal`);
  url.searchParams.set('cols', String(term.cols || 100));
  url.searchParams.set('rows', String(term.rows || 30));
  if (terminal.sessionId) {
    url.searchParams.set('session', terminal.sessionId);
    url.searchParams.set('after', String(terminal.lastSequence || 0));
    if (terminal.attachmentVersion)
      url.searchParams.set('attachmentVersion', String(terminal.attachmentVersion));
  } else if (terminal.startCwd) url.searchParams.set('cwd', terminal.startCwd);
  return url.toString();
}
