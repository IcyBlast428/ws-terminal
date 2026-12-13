import { WorkbenchPreferences } from './preferences.js';
import { appearance } from './state.js';
import type { FileTab } from './types.js';

export function updateEditorStatus(tab: FileTab) {
  if (tab.previewOnly) return;
  const value = tab.editor.getStatus();
  const warning = value.languageUnavailable ? ' · 高亮加载失败，请重选语言或刷新页面' : '';
  tab.cursorStatus.title =
    tab.cursorStatus.textContent = `Ln ${value.line}, Col ${value.column}${value.selected ? ` · 已选择 ${value.selected}` : ''} · ${value.lines} 行 · ${appearance.preferences.useTabs ? 'Tab' : '空格'} ${appearance.preferences.indentSize} · ${WorkbenchPreferences.languages[value.language] || value.language}${warning}`;
}
