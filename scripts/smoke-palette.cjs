'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const {
  chromium,
  baseURL,
  token,
  browserOptions,
  navigateFiles,
  waitForIdentity,
  outputFolder
} = require('./browser-test-support.cjs');

async function main() {
  const browser = await chromium.launch(browserOptions);
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
    assert.equal((await context.request.post(baseURL + '/api/login', { data: { token } })).status(), 204);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    const reads = [];
    page.on('pageerror', (error) => errors.push(error.message));

    // Use two fixture directories with identical basenames and no filesystem writes.
    const alpha = '/fixture/alpha';
    const beta = '/fixture/beta';
    const file = '配置-Frontend.md';
    const names = ['配置-Frontend.md.bak', file, '<tag>.txt'];
    for (let i = 0; i < 250; i++) names.push('record-' + i + '.txt');
    await page.route('**/api/filesystem/list?*', (route) => {
      const path = new URL(route.request().url()).searchParams.get('path');
      if (path !== alpha && path !== beta) return route.continue();
      const entries = (path === alpha ? [file] : names).map((name) => ({
        name,
        path: path + '/' + name,
        type: 'file',
        size: 12
      }));
      return route.fulfill({ json: { path, entries, total: entries.length, truncated: false, query: '' } });
    });
    const payload = (path) => ({
      path,
      content: path,
      size: Buffer.byteLength(path),
      modifiedAt: '2026-01-01T00:00:00Z',
      version: 'a'.repeat(64)
    });
    await page.route('**/api/filesystem/stat?*', (route) =>
      route.fulfill({ json: payload(new URL(route.request().url()).searchParams.get('path')) })
    );
    await page.route('**/api/filesystem/read', (route) => {
      const { path } = route.request().postDataJSON();
      reads.push(path);
      return route.fulfill({ json: payload(path) });
    });

    await page.goto(baseURL);
    await waitForIdentity(page);
    const dialog = page.locator('#utilityDialog');
    const search = dialog.getByRole('combobox', { name: '搜索命令面板', exact: true });
    const filter = (name) => dialog.getByRole('button', { name, exact: true });
    const rows = dialog.locator('#pickerList .picker-item');
    const selected = dialog.locator('#pickerList [aria-selected=true]');
    const label = () => selected.locator('.picker-label').textContent();
    const shot = (name) => dialog.screenshot({ path: path.join(outputFolder, 'palette-' + name + '.png') });

    await navigateFiles(page, alpha);
    await page.getByRole('treeitem', { name: file, exact: true }).waitFor();
    await page.keyboard.press('Control+Shift+p');
    await search.fill('新建 TERMINAL');
    await filter('命令').click();
    assert.equal(await label(), '新建终端');
    assert.equal(await selected.locator('small mark').textContent(), 'terminal');
    await search.fill('重命名终端');
    assert.equal(await selected.count(), 0);
    assert.equal(await search.getAttribute('aria-activedescendant'), null);
    await search.press('Enter');
    assert.ok(await search.isVisible());
    await search.fill('');
    await search.press('ArrowDown');
    await search.press('ArrowDown');
    assert.ok(await selected.isEnabled());
    assert.ok(await selected.evaluate((el) => el.previousElementSibling.disabled));
    await search.press('Alt+ArrowLeft');
    assert.equal(await filter('文件').getAttribute('aria-pressed'), 'true');
    await search.fill('frnd 配');
    assert.equal(await label(), file);
    assert.ok((await selected.locator('.picker-label mark').count()) >= 3);
    await search.dispatchEvent('compositionstart');
    await search.press('Enter');
    assert.ok(await search.isVisible());
    await search.dispatchEvent('compositionend');
    await search.press('Enter');
    await page.locator('.file-pane.active .cm-content').waitFor();
    assert.deepEqual(reads, [alpha + '/' + file]);

    await navigateFiles(page, beta);
    await page.getByRole('treeitem', { name: names.at(-1), exact: true }).waitFor();
    await page.locator('#commandButton').click();
    await filter('文件').click();
    assert.match(await dialog.getByRole('status').textContent(), /^253 项/);
    assert.ok((await rows.count()) < 60);
    const first = await rows.first().elementHandle();
    await search.press('ArrowDown');
    assert.ok(await first.evaluate((el) => el.isConnected));
    await search.press('End');
    assert.equal(await label(), names.at(-1));
    await page.waitForFunction(() => document.querySelector('#pickerList').scrollTop > 0);
    assert.ok((await rows.count()) < 60);
    await search.fill('<tag>');
    assert.equal(await label(), '<tag>.txt');
    assert.equal(await rows.locator('tag').count(), 0);
    await search.fill('不存在的搜索项');
    assert.match(await dialog.locator('#pickerList').textContent(), /无匹配项/);
    await search.fill(file);
    assert.equal(await label(), file);
    assert.equal(await rows.count(), 2);
    await filter('全部').click();
    assert.equal(await rows.count(), 3);
    assert.equal(await rows.locator('small').first().textContent(), alpha + '/' + file);
    await shot('desktop');
    await filter('标签').click();
    assert.equal(await rows.count(), 1);
    await search.press('Escape');
    await page.locator('#openTabs').click();
    await dialog.getByRole('combobox', { name: '搜索标签总览' }).waitFor();
    assert.equal(await dialog.locator('.picker-filters').count(), 0);
    await page.keyboard.press('Escape');

    await page.setViewportSize({ width: 320, height: 550 });
    await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
    await page.locator('#commandButton').tap();
    await filter('文件').tap();
    await search.fill('beta frnd 配置');
    assert.equal(await label(), file);
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth && el.offsetWidth <= innerWidth));
    assert.ok(await search.evaluate((el) => el === document.activeElement));
    await shot('mobile');
    await selected.tap();
    await page.waitForFunction(
      (file) => document.querySelector('.file-pane.active .cm-content')?.textContent === file,
      beta + '/' + file
    );
    assert.deepEqual(reads, [alpha + '/' + file, beta + '/' + file]);
    assert.deepEqual(errors, []);
    await context.request.post(baseURL + '/api/logout');
    console.log('Palette filters, keyboard, IME, ranking, large lists and mobile activation passed.');
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
