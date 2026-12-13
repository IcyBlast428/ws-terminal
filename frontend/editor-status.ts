import { WorkbenchPreferences } from './preferences.js';
import { appearance } from './state.js';
import type { FileTab } from './types.js';

export function updateEditorStatus(tab: FileTab) {
  if (tab.previewOnly) return;
  const value = tab.editor.getStatus();
  tab.cursorStatus.textContent = `Ln ${value.line}, Col ${value.column}${value.selected ? ` · 已选择 ${value.selected}` : ''} · ${value.lines} 行 · ${appearance.preferences.useTabs ? 'Tab' : '空格'} ${appearance.preferences.indentSize} · ${WorkbenchPreferences.languages[value.language] || value.language}`;
}
