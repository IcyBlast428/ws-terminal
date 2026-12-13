import { basicSetup } from 'codemirror';
import { EditorView, keymap } from '@codemirror/view';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import { indentWithTab, emacsStyleKeymap } from '@codemirror/commands';
import { openSearchPanel, gotoLine } from '@codemirror/search';
import { StreamLanguage, HighlightStyle, syntaxHighlighting, indentUnit } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { vim, Vim, type CM5EditorInterface } from '@replit/codemirror-vim';
import type { EditorConfig, EditorHost, EditorSaveEvent, EditorStatus, EditorViewState } from './editor.js';

export { diffLines } from 'diff';

function editorEvent(
  cm: CM5EditorInterface,
  name: 'editor-save' | 'editor-close',
  detail: EditorSaveEvent['detail'] = {}
) {
  cm.getWrapperElement().closest('.file-editor')?.dispatchEvent(new CustomEvent(name, { detail }));
}

Vim.defineEx('write', 'w', (cm) => editorEvent(cm, 'editor-save'));
Vim.defineEx('wq', 'wq', (cm) => editorEvent(cm, 'editor-save', { close: true }));
Vim.defineEx('quit', 'q', (cm) => editorEvent(cm, 'editor-close'));

async function language(filePath: string, selected: EditorStatus['language']): Promise<Extension> {
  switch (selected) {
    case 'javascript':
    case 'typescript': {
      const { javascript } = await import('@codemirror/lang-javascript');
      const typescript = selected === 'typescript';
      return javascript({ typescript, jsx: typescript ? /\.tsx$/i.test(filePath) : /\.jsx$/i.test(filePath) });
    }
    case 'json':
      return (await import('@codemirror/lang-json')).json();
    case 'yaml':
      return (await import('@codemirror/lang-yaml')).yaml();
    case 'python':
      return (await import('@codemirror/lang-python')).python();
    case 'shell':
      return StreamLanguage.define((await import('@codemirror/legacy-modes/mode/shell')).shell);
    case 'ini':
      return StreamLanguage.define((await import('@codemirror/legacy-modes/mode/properties')).properties);
    case 'markdown':
      return (await import('@codemirror/lang-markdown')).markdown();
    case 'html':
      return (await import('@codemirror/lang-html')).html();
    case 'css':
      return (await import('@codemirror/lang-css')).css();
    case 'sql':
      return (await import('@codemirror/lang-sql')).sql();
    case 'plain':
      return [];
  }
}

function editability(disabled: boolean) {
  return [EditorView.editable.of(!disabled), EditorState.readOnly.of(disabled)];
}

export function mount(host: EditorHost, label: string, config: EditorConfig) {
  const editable = new Compartment();
  const syntax = new Compartment();
  const options = new Compartment();
  const bindings = new Compartment();
  const theme = new Compartment();
  let settings = config.preferences;
  const themeExtension = () =>
    EditorView.theme(
      {
        '&': {
          height: '100%',
          fontSize: 'inherit',
          backgroundColor: 'var(--editor-bg)',
          color: 'var(--text)'
        },
        '.cm-scroller': {
          overflow: 'auto',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
          lineHeight: '1.4'
        },
        '.cm-content': { padding: '10px 0 32px' },
        '.cm-gutters': {
          backgroundColor: 'var(--surface)',
          color: 'var(--muted)',
          borderRight: '1px solid var(--line)'
        },
        '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--active-line)' },
        '.cm-cursor': { borderLeftColor: 'var(--text)' },
        '.cm-panels': { backgroundColor: 'var(--panel)', color: 'var(--text)' },
        '.cm-selectionBackground': { backgroundColor: 'var(--selection) !important' }
      },
      { dark: document.documentElement.dataset.theme !== 'light' }
    );
  const preferenceExtensions = () => [
    settings.wordWrap ? EditorView.lineWrapping : [],
    indentUnit.of(settings.useTabs ? '\t' : ' '.repeat(settings.indentSize || 2)),
    EditorState.tabSize.of(settings.indentSize || 2)
  ];
  const bindingExtensions = () =>
    settings.keymap === 'vim'
      ? vim({ status: true })
      : settings.keymap === 'emacs'
        ? keymap.of([
            { key: 'Ctrl-s', run: openSearchPanel },
            {
              key: 'Ctrl-x Ctrl-s',
              run: () => {
                host.dispatchEvent(new CustomEvent('editor-save', { detail: {} }));
                return true;
              }
            },
            ...emacsStyleKeymap
          ])
        : [];
  const view = new EditorView({
    parent: host,
    state: EditorState.create({
      doc: host.value,
      extensions: [
        bindings.of(bindingExtensions()),
        basicSetup,
        syntax.of([]),
        options.of(preferenceExtensions()),
        keymap.of([indentWithTab]),
        editable.of(editability(host.disabled)),
        syntaxHighlighting(
          HighlightStyle.define([
            { tag: tags.keyword, color: 'var(--syntax-keyword)' },
            { tag: [tags.string, tags.regexp], color: 'var(--syntax-string)' },
            { tag: [tags.number, tags.bool, tags.null], color: 'var(--syntax-number)' },
            { tag: tags.comment, color: 'var(--muted)', fontStyle: 'italic' },
            {
              tag: [tags.propertyName, tags.attributeName, tags.variableName],
              color: 'var(--syntax-property)'
            },
            { tag: [tags.typeName, tags.className, tags.tagName], color: 'var(--syntax-number)' }
          ])
        ),
        EditorView.contentAttributes.of({ 'aria-label': label }),
        theme.of(themeExtension()),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) host.dispatchEvent(new Event('editor-change'));
          if (update.docChanged || update.selectionSet) host.dispatchEvent(new Event('editor-status'));
        })
      ]
    })
  });
  // A hidden scroller can report zero. Keep the last visible coordinates for inactive tabs.
  let top = 0,
    left = 0;
  const rememberScroll = () => {
    if (!view.scrollDOM.clientHeight) return;
    top = view.scrollDOM.scrollTop;
    left = view.scrollDOM.scrollLeft;
  };
  view.scrollDOM.addEventListener('scroll', rememberScroll);
  let syntaxGeneration = 0;
  let languageUnavailable = false;
  // A language pack can arrive after a rename, a manual override or tab closure.
  async function updateLanguage() {
    const generation = ++syntaxGeneration;
    languageUnavailable = false;
    let extension: Extension;
    try {
      extension = await language(config.path, config.language);
    } catch {
      if (generation !== syntaxGeneration) return;
      languageUnavailable = true;
      extension = [];
    }
    if (generation !== syntaxGeneration) return;
    view.dispatch({ effects: syntax.reconfigure(extension) });
    host.dispatchEvent(new Event('editor-status'));
  }
  void updateLanguage();

  return {
    get value() {
      return view.state.doc.toString();
    },
    set value(value: string) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
    },
    get disabled() {
      return view.state.readOnly;
    },
    set disabled(value: boolean) {
      if (value !== view.state.readOnly) view.dispatch({ effects: editable.reconfigure(editability(value)) });
    },
    focus: () => view.focus(),
    search: () => openSearchPanel(view),
    gotoLine: () => gotoLine(view),
    remeasure: () => view.requestMeasure(),
    configure(next: EditorConfig) {
      const changed = next.path !== config.path || next.language !== config.language;
      const previous = settings;
      config = next;
      settings = next.preferences;
      const effects = [options.reconfigure(preferenceExtensions()), theme.reconfigure(themeExtension())];
      if (previous.keymap !== settings.keymap) effects.push(bindings.reconfigure(bindingExtensions()));
      if (changed) effects.push(syntax.reconfigure([]));
      view.dispatch({ effects });
      if (changed || languageUnavailable) void updateLanguage();
    },
    getViewState(): EditorViewState {
      rememberScroll();
      return { cursor: view.state.selection.main.head, top, left };
    },
    restoreViewState(position: EditorViewState) {
      const cursor = Math.min(position.cursor, view.state.doc.length);
      const doc = view.state.doc;
      view.dispatch({ selection: { anchor: cursor } });
      top = position.top;
      left = position.left;
      view.requestMeasure({
        read: () => view.scrollDOM.clientHeight,
        write: (height) => {
          if (!height || view.state.doc !== doc || view.state.selection.main.head !== cursor) return;
          view.scrollDOM.scrollTo(left, top);
        }
      });
    },
    getStatus(): EditorStatus {
      const selection = view.state.selection.main;
      const line = view.state.doc.lineAt(selection.head);
      return {
        line: line.number,
        column: selection.head - line.from + 1,
        selected: selection.to - selection.from,
        lines: view.state.doc.lines,
        language: config.language,
        languageUnavailable
      };
    },
    destroy() {
      ++syntaxGeneration;
      view.scrollDOM.removeEventListener('scroll', rememberScroll);
      view.destroy();
    }
  };
}
