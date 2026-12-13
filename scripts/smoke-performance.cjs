'use strict';

const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium, baseURL, token, browserOptions, waitForIdentity } = require('./browser-test-support.cjs');

async function main() {
  const browser = await chromium.launch(browserOptions);
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const login = await context.request.post(baseURL + '/api/login', { data: { token } });
    assert.equal(login.status(), 204);
    const session = await (await context.request.get(baseURL + '/api/session')).json();
    const key = 'ws-terminal-layout:' + session.node.name;
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const scripts = [];
    page.on('request', (r) => {
      if (r.resourceType() === 'script') scripts.push(new URL(r.url()).pathname);
    });
    const group = (files, active) => ({ type: 'group', files, active });
    await page.addInitScript((key) => {
      if (location.hash) localStorage.setItem(key, decodeURIComponent(location.hash.slice(1)));
    }, key);
    const restore = async (layout) => {
      // Set storage before app startup, after the previous page has persisted its own layout.
      await page.goto('about:blank');
      await page.goto(baseURL + '/#' + encodeURIComponent(JSON.stringify(layout)));
      await waitForIdentity(page);
    };

    const picture = '/fixture/preview.png';
    await page.route('**/api/filesystem/preview?*', async (route) => {
      assert.equal(new URL(route.request().url()).searchParams.get('path'), picture);
      await route.fulfill({
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lOYAAAAASUVORK5CYII=',
          'base64'
        )
      });
    });
    await page.goto(baseURL);
    await waitForIdentity(page);
    const initialJS = await page.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .filter((r) => r.initiatorType === 'script')
        .reduce((sum, r) => sum + r.decodedBodySize, 0)
    );
    assert.ok(initialJS > 0 && initialJS < 600000, 'unexpected initial JavaScript payload: ' + initialJS);
    assert.ok(!scripts.some((url) => /editor-runtime-|preview-|pdf\.mjs/.test(url)));
    const chunk = scripts.find((url) => url.includes('/assets/chunks/'));
    assert.ok(chunk);
    assert.match((await context.request.head(baseURL + chunk)).headers()['cache-control'], /immutable/);
    for (const url of ['/', '/assets/app.bundle.js', '/api/session']) {
      assert.equal((await context.request.head(baseURL + url)).headers()['cache-control'], 'no-store');
    }

    await restore(group([picture], picture));
    await page.waitForFunction(() => document.querySelector('.image-preview img')?.naturalWidth === 1);
    assert.equal(await page.locator('.cm-editor').count(), 0);
    assert.ok(!scripts.some((url) => url.includes('editor-runtime-')));
    assert.ok(scripts.some((url) => url.includes('preview-image-')));

    // Simulated slow storage makes ordering deterministic, without writing user files.
    const paths = Array.from({ length: 30 }, (_, i) => '/fixture/file-' + i + '.txt');
    const reads = [];
    let active = 0,
      peak = 0,
      busy = true,
      saved = false;
    const payload = (path) => ({
      path,
      content: path + '\n',
      size: path.length + 1,
      modifiedAt: '2026-01-01T00:00:00Z',
      version: 'a'.repeat(64)
    });
    await page.route('**/api/filesystem/stat?*', (route) =>
      route.fulfill({ json: payload(new URL(route.request().url()).searchParams.get('path')) })
    );
    await page.route('**/api/filesystem/read', async (route) => {
      const { path } = route.request().postDataJSON();
      reads.push(path);
      peak = Math.max(peak, ++active);
      try {
        await delay(120);
        if (busy && path === paths[0]) {
          busy = false;
          await route.fulfill({ status: 429, json: { error: 'busy' } });
        } else await route.fulfill({ json: payload(path) });
      } finally {
        active--;
      }
    });
    await page.route('**/api/filesystem/write', async (route) => {
      const data = route.request().postDataJSON();
      assert.equal(data.path, paths[29]);
      assert.equal(data.expectedVersion, 'a'.repeat(64));
      assert.ok(data.content.includes('saved'));
      assert.ok(reads.length < 29, 'save waited for all hidden files');
      saved = true;
      await route.fulfill({
        json: {
          ...payload(data.path),
          content: data.content,
          size: Buffer.byteLength(data.content),
          version: 'b'.repeat(64)
        }
      });
    });
    await restore({
      type: 'split',
      horizontal: true,
      ratio: 0.6,
      children: [group(paths.slice(0, 15), paths[14]), group(paths.slice(15), paths[29])]
    });
    await page.waitForFunction(() => document.querySelectorAll('.tab-item').length === 30);
    for (let i = 0; i < 200 && reads.length < 2; i++) await delay(10);
    assert.deepEqual(reads.slice(0, 2).sort(), [paths[14], paths[29]].sort());
    await page.getByRole('button', { name: '关闭 file-27.txt', exact: true }).click();
    await page.waitForFunction(() =>
      [...document.querySelectorAll('.file-pane.active .file-editor')].every((el) => el.value && !el.hidden)
    );
    const editor = page.locator('.split-group').last().locator('.file-pane.active .cm-content');
    await editor.click();
    await editor.press('Control+a');
    await page.keyboard.insertText('saved');
    await editor.press('Control+s');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('.file-message')].some((el) => el.textContent === '已保存')
    );
    assert.ok(saved);
    const before = reads.length;
    await page.getByRole('tab', { name: 'file-28.txt', exact: true }).click();
    await page.waitForFunction(
      (path) =>
        [...document.querySelectorAll('.file-pane.active .cm-content')].some((el) => el.textContent === path),
      paths[28]
    );
    assert.ok(reads.indexOf(paths[28]) <= before + 2, 'manual tab selection did not get priority');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('.file-status')].every((el) => !el.textContent.includes('正在读取'))
    );
    assert.ok(peak <= 2, 'concurrent restore requests: ' + peak);
    assert.ok(!reads.includes(paths[27]), 'closed tab was read');
    assert.equal(reads.filter((path) => path === paths[0]).length, 2);
    assert.equal(new Set(reads).size, 29);
    assert.equal(await page.locator('.cm-editor').count(), 3);
    await page.getByRole('tab', { name: 'file-0.txt', exact: true }).click();
    await page.waitForFunction(
      (path) =>
        [...document.querySelectorAll('.file-pane.active .cm-content')].some((el) => el.textContent === path),
      paths[0]
    );
    assert.equal(reads.length, 30, 'prefetched tab should not read twice');
    assert.equal(await page.locator('.file-status.error').count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      JSON.stringify({
        initialJS,
        peak,
        tabs: 30,
        cancelled: 1,
        retries: 1,
        mountedEditors: await page.locator('.cm-editor').count(),
        saved
      })
    );
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
