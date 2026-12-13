'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { WorkbenchEditor } = require('./build/editor');
const { defaults } = require('./build/preferences');

function stubDocument(t) {
  const previous = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'div');
      return new EventTarget();
    }
  };
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
}

test('restored tabs retain buffered text and settings before the editor loads', (t) => {
  stubDocument(t);
  const host = WorkbenchEditor.create('/note.ts', 'note.ts', defaults);
  assert.equal(host.className, 'file-editor');
  assert.equal(host.getStatus().language, 'typescript');
  host.value = '一\n二\n';
  host.disabled = true;
  host.setPath('/note.py');
  assert.equal(host.getStatus().language, 'python');
  host.configure({ ...defaults, language: 'json' });
  assert.equal(host.getStatus().language, 'json');
  host.setLanguage('shell');
  host.setLanguage('invalid');
  host.configure(defaults);
  assert.equal(host.getStatus().language, 'shell');
  host.setLanguage('auto');
  assert.equal(host.getStatus().language, 'python');
  assert.equal(host.getStatus().lines, 3);
  assert.equal(host.value, '一\n二\n');
  assert.equal(host.disabled, true);
  assert.throws(() => WorkbenchEditor.diffLines, /编辑器尚未准备好/);
  host.destroy();
});

test('unmounted previews support layout and teardown without starting CodeMirror', async (t) => {
  stubDocument(t);
  const host = WorkbenchEditor.create('/photo.png', 'photo.png', defaults);
  host.configure({ ...defaults, keymap: 'vim' });
  host.focus();
  host.remeasure();
  assert.equal(host.search(), false);
  assert.equal(host.gotoLine(), false);
  host.destroy();
  host.destroy();
  await host.ensureReady();
  assert.throws(() => WorkbenchEditor.diffLines, /编辑器尚未准备好/);
});
