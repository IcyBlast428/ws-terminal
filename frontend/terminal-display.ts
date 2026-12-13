import type { TerminalCommand } from '../shared/terminal';
import { decreaseFontButton, fontSizeValue, increaseFontButton } from './dom.js';
import { WorkbenchPreferences } from './preferences.js';
import { appearance, desktop, groups } from './state.js';
import { focusedTerminal, terminalTabs } from './tabs.js';
import type { Tab, TerminalTab } from './types.js';

function tabIsVisible(tab: Tab) {
  const group = groups.get(tab.groupId);
  return Boolean(
    tab.pane.clientWidth && group && group.activeTabId === tab.id && tab.pane.classList.contains('active')
  );
}

export function fitTerminal(terminal: TerminalTab) {
  if (!terminal || terminal.type !== 'terminal' || !tabIsVisible(terminal)) {
    return;
  }
  try {
    terminal.fitAddon.fit();
    if (terminal === focusedTerminal() && terminal.connected)
      document.getElementById('shellDetails')!.textContent = terminal.term.cols + ' × ' + terminal.term.rows;
    if (terminal.socket && terminal.connected && terminal.socket.readyState === WebSocket.OPEN) {
      terminal.socket.send(
        JSON.stringify({
          type: 'resize',
          cols: terminal.term.cols,
          rows: terminal.term.rows
        } satisfies TerminalCommand)
      );
    }
  } catch {
    // A split or tab can be between layout states for one animation frame.
  }
}

function fitAllVisibleTerminals() {
  for (const terminal of terminalTabs()) {
    fitTerminal(terminal);
  }
}

export function scheduleFitAllVisibleTerminals() {
  if (desktop.fitFrame) {
    cancelAnimationFrame(desktop.fitFrame);
  }
  desktop.fitFrame = requestAnimationFrame(() => {
    desktop.fitFrame = 0;
    fitAllVisibleTerminals();
  });
}

export function setTerminalFontSize(value: number) {
  appearance.terminalFontSize = Math.max(10, Math.min(24, value));
  appearance.preferences = WorkbenchPreferences.save({
    ...appearance.preferences,
    terminalFontSize: appearance.terminalFontSize
  });
  fontSizeValue.textContent = String(appearance.terminalFontSize);
  decreaseFontButton.disabled = appearance.terminalFontSize <= 10;
  increaseFontButton.disabled = appearance.terminalFontSize >= 24;
  for (const terminal of terminalTabs()) {
    terminal.term.options.fontSize = appearance.terminalFontSize;
  }
  try {
    localStorage.setItem('ws-terminal-font-size', String(appearance.terminalFontSize));
  } catch {
    // Font size persistence is optional.
  }
  scheduleFitAllVisibleTerminals();
}
