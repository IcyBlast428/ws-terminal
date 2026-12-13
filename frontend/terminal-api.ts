import type { Terminal } from '@xterm/xterm';
import { api, requestJson } from './http.js';
import type { SessionInfo, TerminalTab } from './types.js';

export async function listTerminalSessions() {
  const result = await requestJson<{ sessions: SessionInfo[] }>('/api/terminals', {
    signal: AbortSignal.timeout(6000)
  });
  return result.sessions;
}

export function endTerminalSession(id: string, attachmentVersion: number) {
  const params = new URLSearchParams({ id, attachmentVersion: String(attachmentVersion) });
  return api(`/api/terminals?${params}`, { method: 'DELETE', signal: AbortSignal.timeout(8000) });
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
