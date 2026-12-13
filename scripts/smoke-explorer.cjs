'use strict';

const assert = require('node:assert/strict');
const {
  chromium,
  baseURL,
  token,
  browserOptions,
  waitForIdentity,
  navigateFiles,
  editPath
} = require('./browser-test-support.cjs');

// The tree and clipboard checks use an isolated listing. No filesystem mutation
// goes to the server, even if a confirmation control regresses.
async function main() {
  const browser = await chromium.launch(browserOptions);
  try {
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, hasTouch: true });
    const response = await context.request.post(baseURL + '/api/login', { data: { token } });
    assert.equal(response.status(), 204);
    const page = await context.newPage();
    const folder = '/sample/workspace';
    const errors = [];
    let mutations = 0;
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/api/filesystem/**', async (route) => {
      const request = route.request();
      if (request.method() !== 'GET') {
        mutations++;
        return route.abort();
      }
      const url = new URL(request.url());
      const path = url.searchParams.get('path');
      if (!url.pathname.endsWith('/list') || !path?.startsWith(folder)) return route.continue();
      const names = path === folder ? ['docs', 'README.md', 'settings.yaml'] : ['child.txt'];
      const entries = names.map((name) => ({
        path: path + '/' + name,
        name,
        type: name === 'docs' ? 'directory' : 'file',
        size: 60
      }));
      return route.fulfill({
        json: {
          path,
          entries,
          total: names.length,
          truncated: false,
          offset: 0,
          revision: 'sample',
          query: ''
        }
      });
    });
    await page.goto(baseURL);
    await waitForIdentity(page);
    await navigateFiles(page, folder);
    const row = (name) => page.getByRole('treeitem', { name, exact: true });
    const btn = (name) => page.getByRole('button', { name, exact: true });
    const selected = (name) => row(name).getAttribute('aria-selected');
    const focused = (name) => row(name).evaluate((el) => el === document.activeElement);
    await row('docs').waitFor();
    assert.equal(await page.locator('#selectionToolbar').isVisible(), false);
    assert.equal(await page.locator('.tree-select:visible').count(), 0);
    assert.equal(await page.locator('.tree-main[tabindex="0"]').count(), 1);
    await page.locator('#workspace').evaluate((host) => host.style.setProperty('--explorer-width', '215px'));
    const panel = page.locator('#filesPanel');
    assert.equal(await panel.evaluate((el) => el.scrollWidth), 215);
    assert.ok(
      await page
        .locator('.tree-action')
        .first()
        .evaluate((el) => getComputedStyle(el).opacity === '1')
    );
    assert.ok(await page.locator('.tree-size').first().boundingBox());
    if (process.env.WS_TERMINAL_QA_DIR)
      await page
        .locator('#fileExplorer')
        .screenshot({ path: process.env.WS_TERMINAL_QA_DIR + '/explorer.png' });
    await row(folder).press('ArrowDown');
    assert.ok(await focused('docs'));
    await page.keyboard.press('ArrowRight');
    await row('child.txt').waitFor();
    assert.ok(await focused('docs'));
    await page.keyboard.press('ArrowRight');
    assert.ok(await focused('child.txt'));
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    assert.ok(await focused('docs'));
    assert.equal(await row('child.txt').count(), 0);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Shift+F10');
    await page.locator('#treeContextMenu button:focus').waitFor();
    await page.keyboard.press('Escape');
    assert.ok(await focused('README.md'));
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Space');
    assert.equal(await selected('settings.yaml'), 'true');
    assert.equal(await selected('README.md'), 'true');

    const filter = page.locator('#treeFilter');
    await filter.fill('yaml');
    assert.match(await page.locator('#hiddenSelection').innerText(), /1 项不可见/);
    await btn('删除所选').click();
    await btn('仅可见的 1 项').click();
    const message = page.locator('#utilityBody');
    assert.match(await message.innerText(), /settings\.yaml/);
    assert.doesNotMatch(await message.innerText(), /README/);
    await btn('取消').click();
    await page.locator('#selectAllEntries').uncheck();
    assert.equal(await page.locator('#selectionCount').innerText(), '1');
    await btn('删除所选').click();
    await btn('全部 1 项（含不可见项）').waitFor();
    await btn('取消').click();
    await btn('剪切所选').click();
    await btn('全部 1 项（含不可见项）').waitFor();
    await btn('取消').click();
    assert.equal(await page.locator('#clipboardRow').isVisible(), false);
    await btn('仅保留可见项').click();
    await filter.fill('');
    assert.equal(await selected('README.md'), 'false');
    await page.locator('#multiSelectButton').click();
    await page.locator('#selectAllEntries').check();
    await btn('清空全部选择').click();
    assert.equal(await page.locator('.tree-row.selected').count(), 0);
    await page.locator('#multiSelectButton').tap();
    await row('docs').locator('.tree-chevron').tap();
    await row('child.txt').tap();
    assert.equal(await selected('child.txt'), 'true');
    await row('docs').locator('.tree-chevron').tap();
    assert.match(await page.locator('#hiddenSelection').innerText(), /1 项不可见/);
    assert.equal(await panel.evaluate((el) => el.scrollWidth), 215);
    if (process.env.WS_TERMINAL_QA_DIR)
      await page
        .locator('#fileExplorer')
        .screenshot({ path: process.env.WS_TERMINAL_QA_DIR + '/explorer-selected.png' });
    await row('docs').press('Escape');
    assert.equal(await page.locator('#selectionToolbar').isVisible(), false);
    await editPath(page);
    await page.locator('#pathInput').fill('/other/path');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#pathInput').inputValue(), folder);
    assert.ok(await page.locator('#breadcrumbs').isVisible());
    assert.equal(mutations, 0);
    assert.deepEqual(errors, []);
    await context.request.post(baseURL + '/api/logout');
    console.log(
      'Explorer keyboard navigation, path editing, selection scope and cancelled batch operations passed.'
    );
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
