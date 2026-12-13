import { byId } from './dom.js';
import { focusedTerminal } from './tabs.js';
import type { TerminalTab } from './types.js';

const row = byId('terminalKeys');
const ctrl = row.querySelector<HTMLButtonElement>('[data-key=ctrl]')!;
let armed: TerminalTab | null = null;

function setModifier(tab: TerminalTab | null) {
  armed = tab;
  ctrl.setAttribute('aria-pressed', String(Boolean(tab)));
}

export function clearModifier(tab: TerminalTab) {
  if (armed === tab) setModifier(null);
}

export function consumeModifier(tab: TerminalTab, data: string) {
  if (armed !== tab) return data;
  setModifier(null);
  // A chord needs one ASCII key. Leave multi-character input and escape sequences intact.
  if (!/^[a-zA-Z@\[\\\]\^_]$/.test(data)) return data;
  return String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31);
}

export function refreshKeys() {
  const tab = focusedTerminal();
  row.hidden = !tab?.connected || Boolean(tab.pane.querySelector('.terminal-search'));
  if (armed && (armed !== tab || !tab?.connected)) setModifier(null);
}

export function setupTerminalKeys() {
  row.addEventListener('pointerdown', (e) => e.preventDefault());
  row.addEventListener('click', (event) => {
    const tab = focusedTerminal();
    const key = (event.target as Element).closest<HTMLButtonElement>('button')?.dataset.key;
    if (!key || !tab?.connected || row.hidden) return;
    if (key === 'ctrl') setModifier(armed === tab ? null : tab);
    else {
      const direction: Record<string, string> = { up: 'A', down: 'B', right: 'C', left: 'D' };
      const esc = '\x1b';
      const leader = armed === tab ? '[1;5' : tab.term.modes.applicationCursorKeysMode ? 'O' : '[';
      const input = key === 'escape' ? esc : key === 'tab' ? '\t' : esc + leader + direction[key];
      setModifier(null);
      tab.term.input(input, true);
    }
    tab.term.focus();
  });
  window.addEventListener('blur', () => setModifier(null));
  matchMedia('(max-width: 740px)').addEventListener('change', () => setModifier(null));
}
