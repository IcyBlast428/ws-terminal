'use strict';
const assert = require('node:assert/strict');
const {
  chromium,
  baseURL,
  token,
  browserOptions,
  waitForIdentity,
  navigateFiles,
  endTab
} = require('./browser-test-support.cjs');

async function main() {
  const browser = await chromium.launch(browserOptions);
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, hasTouch: true });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const root = '/fixture/tabs';
  const files = ['alpha.txt', 'base.txt', 'charlie.txt', 'delta.txt'];
  const picture = 'demo.png';
  const text = Array.from({ length: 180 }, (_, i) => 'sample-row-' + (1000 + i)).join('\n');
  let version = 'a'.repeat(64);
  const read = (file) => ({
    path: file,
    content: text,
    size: text.length,
    version,
    modifiedAt: '2026-12-13T00:00:00Z'
  });
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const selected = page.locator('.split-group.focused .tab-item.active .tab-select');
  const editor = page.locator('.split-group.focused .file-pane.active .cm-content');
  const option = (name) => page.locator('#pickerList').getByRole('option', { name });
  const order = () => page.locator('.tab-select').allTextContents();
  const sessions = async () => (await (await context.request.get(baseURL + '/api/terminals')).json()).sessions;
  const waitTab = async (name) => {
    await page.waitForFunction(
      (name) =>
        document.querySelector('.split-group.focused .tab-item.active .tab-select')?.textContent === name,
      name
    );
  };
  const key = async (chord, expected) => {
    await page.keyboard.press(chord);
    await waitTab(expected);
  };
  try {
    assert.equal((await context.request.post(baseURL + '/api/login', { data: { token } })).status(), 204);
    await page.route('**/api/filesystem/list?*', (route) => {
      const path = new URL(route.request().url()).searchParams.get('path');
      if (path !== root) return route.continue();
      const entries = [...files, picture].map((name) => ({
        path: path + '/' + name,
        name,
        type: 'file',
        size: text.length
      }));
      return route.fulfill({ json: { path, entries, total: entries.length, truncated: false, query: '' } });
    });
    await page.route('**/api/filesystem/preview?*', (route) => {
      assert.equal(new URL(route.request().url()).searchParams.get('path'), root + '/' + picture);
      return route.fulfill({
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lOYAAAAASUVORK5CYII=',
          'base64'
        )
      });
    });
    await page.route('**/api/filesystem/stat?*', (route) =>
      route.fulfill({ json: read(new URL(route.request().url()).searchParams.get('path')) })
    );
    await page.route('**/api/filesystem/read', (route) =>
      route.fulfill({ json: read(route.request().postDataJSON().path) })
    );
    await page.goto(baseURL);
    await waitForIdentity(page);
    await navigateFiles(page, root);
    for (const name of files) {
      await page.getByRole('treeitem', { name, exact: true }).click();
      await waitTab(name);
      await editor.waitFor();
    }
    const [a, b, c, d] = files;
    await tab(b).click({ button: 'right' });
    await option('固定当前文件').click();
    assert.deepEqual(await order(), [b, a, c, d]);
    await tab(d).dragTo(tab(a), { targetPosition: { x: 3, y: 10 } });
    assert.deepEqual(await order(), [b, d, a, c]);
    await tab(d).focus();
    await tab(d).press('Shift+ArrowLeft');
    assert.deepEqual(await order(), [b, d, a, c], 'ordinary tab cannot cross pinned tabs');
    await tab(d).press('Shift+ArrowRight');
    assert.deepEqual(await order(), [b, a, d, c]);
    await tab(d).press('Home');
    await waitTab(b);
    await key('ArrowRight', a);
    await key('End', c);
    await key('Control+Alt+ArrowRight', b);
    await key('Control+Alt+e', c);
    await key('Control+Alt+ArrowLeft', d);
    const socket = page.waitForEvent('websocket');
    await page.locator('.new-terminal-button').click();
    let inputs = 0;
    (await socket).on('framesent', ({ payload }) => {
      if (JSON.parse(String(payload)).type === 'input') inputs++;
    });
    await page.locator('[data-connection=ready]').waitFor();
    const [session] = await sessions();
    await key('Control+Alt+e', d);
    await editor.press('Control+End');
    await page.waitForFunction(() => document.querySelector('.file-pane.active .cm-scroller').scrollTop > 1000);
    const cursor = page.locator('.file-pane.active .cursor-position');
    const scroll = () => page.locator('.file-pane.active .cm-scroller').evaluate((node) => node.scrollTop);
    await page.keyboard.insertText(' pending');
    const mark = await cursor.textContent();
    await page.locator('.group-dock').click();
    await page.locator('.split-layout.vertical').waitFor();
    await page.setViewportSize({ width: 320, height: 700 });
    await page.locator('.workspace.explorer-hidden').waitFor();
    assert.equal(await cursor.textContent(), mark);
    assert.ok((await scroll()) > 1000);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.locator('#filesPanel').waitFor();
    await page.locator('.split-group.focused .group-dock').click();
    await page.locator('.split-layout').waitFor({ state: 'detached' });
    assert.equal((await sessions())[0].pid, session.pid);
    await tab(a).click();
    await page.locator('.group-options').click();
    await option(/关闭其他无修改文件/).click();
    assert.deepEqual(await order(), [b, a, d, 'Terminal 1']);
    await tab(d).click();
    assert.equal(await cursor.textContent(), mark);
    assert.equal(await editor.evaluate((el) => el.closest('.file-editor').value), text + ' pending');
    await editor.press('Control+z');
    await page.waitForFunction(() => !document.querySelector('.tab-select.dirty'));
    assert.equal(await editor.evaluate((el) => el.closest('.file-editor').value), text);

    // The previous PTY stays visible while the preview has no editor to receive focus.
    await tab('Terminal 1').click();
    await page.locator('.group-options').click();
    await option('将当前标签移到右侧分屏').click();
    await page.locator('.split-layout.horizontal').waitFor();
    await tab(d).click();
    await page.getByRole('treeitem', { name: picture, exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.focused .image-preview img')?.naturalWidth === 1);
    await page.locator('.xterm-screen').click();
    await page.locator('.focused .xterm-helper-textarea:focus').waitFor({ state: 'attached' });
    const beforePreview = inputs;
    await key('Control+Alt+e', picture);
    assert.ok(await page.evaluate(() => !document.activeElement.closest('.xterm')));
    await page.keyboard.press('q');
    await page.getByRole('button', { name: '关闭 ' + picture, exact: true }).click();
    await tab(picture).waitFor({ state: 'detached' });
    assert.equal(inputs, beforePreview, 'switching to a preview must not send keystrokes to the previous PTY');
    await endTab(page, 'Terminal 1');
    await page.locator('.terminal-pane').waitFor({ state: 'detached' });
    assert.equal((await sessions()).length, 0);
    await tab(a).click();
    await page.locator('.group-options').click();
    await option('将当前标签移到右侧分屏').click();
    await page.locator('.split-layout.horizontal').waitFor();
    await tab(d).click();
    await editor.press('Control+End');
    await editor.press('ArrowLeft');
    const before = await cursor.filter({ hasText: 'Ln 180' }).innerText();
    await page.waitForFunction(
      () => document.querySelector('.focused .file-pane.active .cm-scroller')?.scrollTop > 1000
    );
    const position = await page
      .locator('.focused .file-pane.active .cm-scroller')
      .evaluate((node) => node.scrollTop);
    await page.reload();
    await waitTab(d);
    await editor.waitFor();
    assert.deepEqual(await order(), [b, d, a]);
    assert.equal(await page.locator('.tab-item.pinned .tab-select').textContent(), b);
    assert.equal(await selected.textContent(), d);
    assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage).includes('sample-row-'))));
    await page.waitForFunction(
      (before) => document.querySelector('.focused .file-pane.active .cursor-position')?.textContent === before,
      before
    );
    await page.waitForFunction(
      (top) =>
        Math.abs(document.querySelector('.focused .file-pane.active .cm-scroller')?.scrollTop - top) < 40,
      position
    );
    version = 'b'.repeat(64);
    await page.reload();
    await waitTab(d);
    await editor.waitFor();
    assert.match(
      await page.locator('.focused .file-pane.active .cursor-position').textContent(),
      /^Ln 1, Col 1 /
    );
    assert.deepEqual(errors, []);
    console.log(
      'Tab order, pin boundary, keyboard navigation, recent tabs, safe cleanup, original PTY, undo, preview input isolation, split focus and versioned cursor restoration passed.'
    );
  } finally {
    await context.request.post(baseURL + '/api/logout').catch(() => {});
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
