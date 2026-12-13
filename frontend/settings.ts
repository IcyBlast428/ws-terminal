import { directoryTreeEl, utilityActions, utilityBody } from './dom.js';
import { updateEditorStatus } from './editor-status.js';
import { WorkbenchPreferences, type Preferences } from './preferences.js';
import { appearance, tabs } from './state.js';
import { scheduleFitAllVisibleTerminals, setTerminalFontSize } from './terminal-display.js';
import { effectiveTheme, terminalTheme } from './theme.js';
import { actionButton, choose, openUtility } from './ui.js';
import { refreshPreview } from './viewer.js';

export function setFileFontSize(value: number) {
  const size = Math.max(10, Math.min(28, value));
  const changed = appearance.fileFontSize !== size;
  appearance.fileFontSize = size;
  document.documentElement.style.setProperty('--file-font-size', `${appearance.fileFontSize}px`);
  appearance.preferences = WorkbenchPreferences.save({
    ...appearance.preferences,
    fileFontSize: appearance.fileFontSize
  });
  for (const tab of tabs.values()) {
    if (tab.type === 'file') {
      tab.editor.style.fontSize = `${appearance.fileFontSize}px`;
      if (changed && tab.viewer === 'markdown' && !tab.loading) refreshPreview(tab);
    }
  }
  try {
    localStorage.setItem('ws-terminal-file-font-size', String(appearance.fileFontSize));
  } catch {
    // Font size persistence is optional.
  }
}

export function setTreeFontSize(value: number) {
  appearance.treeFontSize = Math.max(12, Math.min(22, value));
  appearance.preferences = WorkbenchPreferences.save({
    ...appearance.preferences,
    treeFontSize: appearance.treeFontSize
  });
  directoryTreeEl.style.setProperty('--tree-font-size', `${appearance.treeFontSize}px`);
  try {
    localStorage.setItem('ws-terminal-tree-font-size', String(appearance.treeFontSize));
  } catch {
    // Tree font size persistence is optional.
  }
}

export function applyPreferences(value: Preferences) {
  const oldTheme = document.documentElement.dataset.theme || effectiveTheme();
  appearance.preferences = WorkbenchPreferences.save(value);
  const theme = effectiveTheme();
  document.documentElement.dataset.theme = theme;
  setTerminalFontSize(appearance.preferences.terminalFontSize);
  setFileFontSize(appearance.preferences.fileFontSize);
  setTreeFontSize(appearance.preferences.treeFontSize);
  for (const tab of tabs.values()) {
    if (tab.type === 'terminal') {
      tab.term.options.theme = terminalTheme();
      tab.term.options.cursorBlink = appearance.preferences.cursorBlink;
      tab.term.options.scrollback = appearance.preferences.scrollback;
    } else {
      tab.editor.configure(appearance.preferences);
      updateEditorStatus(tab);
      if (oldTheme !== theme && tab.viewer === 'markdown' && !tab.loading) refreshPreview(tab);
    }
  }
  scheduleFitAllVisibleTerminals();
}

type PreferenceKey<T> = {
  [K in keyof Preferences]: Preferences[K] extends T ? K : never;
}[keyof Preferences];

function appendField(panel: HTMLElement, label: string, control: HTMLInputElement | HTMLSelectElement) {
  const row = document.createElement('label');
  row.className = 'settings-field';
  const caption = document.createElement('span');
  caption.textContent = label;
  control.setAttribute('aria-label', label);
  row.append(caption, control);
  panel.append(row);
}

function selectField<K extends PreferenceKey<string>>(
  panel: HTMLElement,
  key: K,
  label: string,
  options: Record<Preferences[K], string>
) {
  const select = document.createElement('select');
  for (const [value, text] of Object.entries<string>(options)) select.add(new Option(text, value));
  select.value = appearance.preferences[key];
  select.addEventListener('change', () => {
    applyPreferences({ ...appearance.preferences, [key]: select.value });
  });
  appendField(panel, label, select);
}

function checkboxField(panel: HTMLElement, key: PreferenceKey<boolean>, label: string) {
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = appearance.preferences[key];
  input.addEventListener('change', () => {
    applyPreferences({ ...appearance.preferences, [key]: input.checked });
  });
  appendField(panel, label, input);
}

function numberField(
  panel: HTMLElement,
  key: PreferenceKey<number>,
  label: string,
  min: number,
  max: number,
  step = 1
) {
  const input = document.createElement('input');
  input.type = 'number';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(appearance.preferences[key]);
  input.addEventListener('change', () => {
    applyPreferences({ ...appearance.preferences, [key]: Number(input.value) });
    input.value = String(appearance.preferences[key]);
  });
  appendField(panel, label, input);
}

export function showSettingsDialog(
  shortcutOptions: () => readonly { label: string; shortcut: string }[],
  active = 'appearance'
) {
  openUtility('设置');
  const layout = document.createElement('div');
  layout.className = 'settings-layout';
  const navigation = document.createElement('div');
  navigation.className = 'settings-tabs';
  navigation.setAttribute('role', 'tablist');
  navigation.setAttribute('aria-label', '设置分类');
  const sections = document.createElement('div');
  sections.className = 'settings-sections';
  layout.append(navigation, sections);
  utilityBody.append(layout);

  const pages: { id: string; panel: HTMLElement; button: HTMLButtonElement }[] = [];
  function choosePanel(id: string) {
    active = id;
    for (const page of pages) {
      const selected = page.id === active;
      page.panel.hidden = !selected;
      page.button.setAttribute('aria-selected', String(selected));
      page.button.tabIndex = selected ? 0 : -1;
    }
  }
  function addPanel(id: string, title: string) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = title;
    button.setAttribute('role', 'tab');
    button.id = `settings-tab-${id}`;
    button.setAttribute('aria-controls', `settings-panel-${id}`);
    button.addEventListener('click', () => choosePanel(id));
    navigation.append(button);
    const panel = document.createElement('section');
    panel.id = `settings-panel-${id}`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', button.id);
    sections.append(panel);
    pages.push({ id, panel, button });
    return panel;
  }
  navigation.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'].includes(event.key)) return;
    event.preventDefault();
    const index = pages.findIndex((page) => page.id === active);
    const step = ['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : -1;
    const next = pages[(index + step + pages.length) % pages.length];
    choosePanel(next.id);
    next.button.focus();
  });

  const display = addPanel('appearance', '外观');
  selectField(display, 'theme', '主题', { dark: '深色', light: '浅色', system: '跟随系统' });
  numberField(display, 'treeFontSize', '目录字号', 12, 22);
  const editor = addPanel('editor', '编辑器');
  numberField(editor, 'fileFontSize', '编辑器字号', 10, 28);
  checkboxField(editor, 'wordWrap', '自动换行');
  numberField(editor, 'indentSize', '缩进宽度', 1, 8);
  checkboxField(editor, 'useTabs', '使用 Tab 缩进');
  selectField(editor, 'keymap', '编辑器键位', { default: '标准', vim: 'Vim', emacs: 'Emacs 风格' });
  selectField(editor, 'language', '默认语言', WorkbenchPreferences.languages);
  const terminal = addPanel('terminal', '终端');
  numberField(terminal, 'terminalFontSize', '终端字号', 10, 24);
  checkboxField(terminal, 'cursorBlink', '光标闪烁');
  numberField(terminal, 'scrollback', '回滚行数', 1000, 50000, 1000);

  const shortcuts = addPanel('shortcuts', '快捷键');
  for (const command of shortcutOptions()) {
    const row = document.createElement('div');
    row.className = 'shortcut-row';
    const label = document.createElement('span');
    label.textContent = command.label;
    const shortcut = document.createElement('kbd');
    shortcut.textContent = command.shortcut;
    row.append(label, shortcut);
    shortcuts.append(row);
  }
  utilityActions.append(
    actionButton('恢复默认', async () => {
      const reset = await choose('恢复默认设置', '恢复本浏览器的外观、编辑器和终端设置？', [
        { label: '取消', value: false },
        { label: '恢复默认', value: true }
      ]);
      if (reset) applyPreferences(WorkbenchPreferences.defaults);
      showSettingsDialog(shortcutOptions, active);
    })
  );
  choosePanel(active);
}
