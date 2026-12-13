export const languages = Object.freeze({
  auto: '自动识别',
  plain: '纯文本',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  json: 'JSON',
  yaml: 'YAML',
  python: 'Python',
  shell: 'Shell',
  ini: 'INI',
  markdown: 'Markdown',
  html: 'HTML',
  css: 'CSS',
  sql: 'SQL'
});

export type Language = keyof typeof languages;
export interface Preferences {
  theme: 'dark' | 'light' | 'system';
  wordWrap: boolean;
  indentSize: number;
  useTabs: boolean;
  keymap: 'default' | 'vim' | 'emacs';
  language: Language;
  terminalFontSize: number;
  fileFontSize: number;
  treeFontSize: number;
  cursorBlink: boolean;
  scrollback: number;
}

export const defaults: Readonly<Preferences> = Object.freeze({
  theme: 'dark',
  wordWrap: false,
  indentSize: 2,
  useTabs: false,
  keymap: 'default',
  language: 'auto',
  terminalFontSize: 14,
  fileFontSize: 13,
  treeFontSize: 14,
  cursorBlink: true,
  scrollback: 8000
});

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && Object.hasOwn(languages, value);
}

const limits = {
  indentSize: [1, 8],
  terminalFontSize: [10, 24],
  fileFontSize: [10, 28],
  treeFontSize: [12, 22],
  scrollback: [1000, 50000]
} as const;

export function normalize(value: unknown): Preferences {
  const result = { ...defaults };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;

  const input = value as Record<string, unknown>;
  const { theme, keymap, language } = input;
  if (theme === 'dark' || theme === 'light' || theme === 'system') result.theme = theme;
  if (keymap === 'default' || keymap === 'vim' || keymap === 'emacs') result.keymap = keymap;
  if (isLanguage(language)) result.language = language;
  for (const key of ['wordWrap', 'useTabs', 'cursorBlink'] as const) {
    if (typeof input[key] === 'boolean') result[key] = input[key];
  }
  for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
    const [min, max] = limits[key];
    const number = input[key];
    if (typeof number === 'number' && Number.isInteger(number)) {
      result[key] = Math.min(max, Math.max(min, number));
    }
  }
  return result;
}

export function load(): Preferences {
  try {
    const saved = localStorage.getItem('ws-terminal-preferences');
    if (saved) return normalize(JSON.parse(saved));
    const migrated: Record<string, number> = {};
    for (const [key, old] of Object.entries({
      terminalFontSize: 'font-size',
      fileFontSize: 'file-font-size',
      treeFontSize: 'tree-font-size'
    })) {
      const value = localStorage.getItem(`ws-terminal-${old}`);
      if (value !== null) migrated[key] = Number(value);
    }
    return normalize(migrated);
  } catch {
    return { ...defaults };
  }
}

export function save(value: unknown): Preferences {
  const result = normalize(value);
  try {
    localStorage.setItem('ws-terminal-preferences', JSON.stringify(result));
  } catch {
    /* Preferences still apply to the current page when storage is unavailable. */
  }
  return result;
}

export const WorkbenchPreferences = { defaults, languages, normalize, load, save };
