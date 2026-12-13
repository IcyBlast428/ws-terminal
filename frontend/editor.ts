import { isLanguage, load, type Preferences, type Language } from './preferences.js';

export interface EditorViewState {
  cursor: number;
  top: number;
  left: number;
}

export interface EditorStatus {
  line: number;
  column: number;
  selected: number;
  lines: number;
  language: Exclude<Language, 'auto'>;
  languageUnavailable?: boolean;
}

export type EditorSaveEvent = CustomEvent<{ close?: boolean }>;

export type EditorHost = HTMLDivElement & {
  value: string;
  disabled: boolean;
  ensureReady(): Promise<void>;
  search(): boolean;
  gotoLine(): boolean;
  setPath(path: string): void;
  setLanguage(language: string): void;
  configure(value: Preferences): void;
  getStatus(): EditorStatus;
  getViewState(): EditorViewState | undefined;
  restoreViewState(position: EditorViewState): void;
  destroy(): void;
  remeasure(): void;
  addEventListener(type: 'editor-save', listener: (event: EditorSaveEvent) => void): void;
};

export interface EditorConfig {
  path: string;
  language: EditorStatus['language'];
  preferences: Preferences;
}

const patterns: [EditorStatus['language'], RegExp][] = [
  ['typescript', /\.tsx?$/i],
  ['javascript', /\.(js|mjs|cjs|jsx)$/i],
  ['json', /\.json$/i],
  ['yaml', /\.ya?ml$/i],
  ['python', /\.py$/i],
  ['shell', /\.(sh|bash|zsh)$/i],
  ['ini', /\.(conf|ini|service|env|properties)$/i],
  ['markdown', /\.(md|markdown)$/i],
  ['html', /\.html?$/i],
  ['css', /\.css$/i],
  ['sql', /\.sql$/i]
];

function languageName(filePath: string, selected: Language = 'auto'): EditorStatus['language'] {
  if (selected !== 'auto') return selected;
  return patterns.find(([, pattern]) => pattern.test(filePath))?.[0] ?? 'plain';
}

type EditorRuntime = typeof import('./editor-runtime.js');
let runtime: EditorRuntime | undefined;

async function loadRuntime(): Promise<EditorRuntime> {
  if (runtime) return runtime;
  try {
    runtime = await import('./editor-runtime.js');
    return runtime;
  } catch (cause) {
    throw new Error('编辑器加载失败，请重新读取文件。若仍失败，请保留未保存内容后刷新页面。', { cause });
  }
}

// A restored tab or a binary preview needs an element, but no CodeMirror view.
// Only the document read path and the merge dialog request a real editor.
function create(filePath: string, label: string, initial = load()): EditorHost {
  const host = document.createElement('div') as EditorHost;
  host.className = 'file-editor';
  let editor: ReturnType<EditorRuntime['mount']> | undefined;
  let pending: Promise<void> | undefined;
  let destroyed = false;
  let text = '';
  let lineCount = 1;
  let disabled = false;
  let preferences = initial;
  let override: Language = 'auto';
  const config = (): EditorConfig => ({
    path: filePath,
    language: languageName(filePath, override === 'auto' ? preferences.language : override),
    preferences
  });

  Object.defineProperties(host, {
    value: {
      get: () => editor?.value ?? text,
      set(value: string) {
        if (editor) {
          editor.value = value;
          return;
        }
        text = value;
        lineCount = 1;
        // Avoid allocating an array of every line in an inactive restored tab.
        for (let offset = text.indexOf('\n'); offset !== -1; offset = text.indexOf('\n', offset + 1)) {
          lineCount++;
        }
      }
    },
    disabled: {
      get: () => editor?.disabled ?? disabled,
      set(value: boolean) {
        if (editor) editor.disabled = value;
        else disabled = value;
      }
    }
  });
  host.ensureReady = () => {
    if (editor || destroyed) return Promise.resolve();
    pending ??= loadRuntime()
      .then(({ mount }) => {
        if (destroyed) return;
        try {
          editor = mount(host, label, config());
          text = '';
        } catch (cause) {
          host.replaceChildren();
          throw new Error('编辑器初始化失败，请重新读取文件或刷新页面。', { cause });
        }
      })
      .finally(() => {
        pending = undefined;
      });
    return pending;
  };
  host.focus = () => editor?.focus();
  host.getViewState = () => editor?.getViewState();
  host.restoreViewState = (position) => editor?.restoreViewState(position);
  host.search = () => editor?.search() ?? false;
  host.gotoLine = () => editor?.gotoLine() ?? false;
  host.remeasure = () => editor?.remeasure();
  host.setPath = (path) => {
    filePath = path;
    editor?.configure(config());
  };
  host.setLanguage = (value) => {
    if (!isLanguage(value)) return;
    override = value;
    editor?.configure(config());
  };
  host.configure = (value) => {
    preferences = value;
    editor?.configure(config());
  };
  host.getStatus = () =>
    editor?.getStatus() ?? {
      line: 1,
      column: 1,
      selected: 0,
      lines: lineCount,
      language: config().language
    };
  host.destroy = () => {
    destroyed = true;
    editor?.destroy();
    editor = undefined;
    text = '';
    lineCount = 1;
  };
  return host;
}

export const WorkbenchEditor = {
  create,
  languageName,
  // Text file reads await ensureReady before enabling edits or synchronous saves.
  get diffLines(): EditorRuntime['diffLines'] {
    if (!runtime) throw new Error('编辑器尚未准备好，请重新读取文件');
    return runtime.diffLines;
  }
};
