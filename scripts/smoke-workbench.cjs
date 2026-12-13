'use strict';
// Run against a disposable server. Each test signs in to a separate browser context.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {
  chromium,
  baseURL,
  token,
  browserOptions,
  waitForIdentity,
  outputFolder,
  navigateFiles
} = require('./browser-test-support.cjs');

async function main() {
  const desktop = { width: 1366, height: 768 };
  await fs.mkdir(outputFolder, { recursive: true });
  const browser = await chromium.launch(browserOptions);
  const context = await browser.newContext({ viewport: desktop, hasTouch: true });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const folder = '/tmp/workbench-' + randomUUID();
  const file = folder + '/settings.yaml';
  const api = async (endpoint, data) => {
    const response = await context.request.fetch(
      baseURL + '/api/' + endpoint,
      data ? { method: 'POST', data } : {}
    );
    assert.ok(response.ok(), endpoint + ' ' + response.status());
    return response.status() === 204 ? undefined : response.json();
  };
  const mutate = (operation, path, name) => api('filesystem/mutate', { operation, path, name });
  const pid = async () => {
    const { sessions } = await api('terminals');
    assert.equal(sessions.length, 1);
    assert.ok(sessions[0].attached);
    return sessions[0].pid;
  };
  const shot = (name) => page.screenshot({ path: path.join(outputFolder, 'workbench-1.6-' + name + '.png') });
  const active = page.locator('.split-group.focused');
  const editor = active.locator('.file-pane.active .cm-content');
  const dock = active.locator('.group-dock');
  const save = active.locator('.save-button');
  const switchTab = async (name) => {
    await page.locator('#openTabs').tap();
    await page.getByRole('option', { name }).tap();
  };
  const noOverflow = async () => {
    assert.ok(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          Array.from(document.querySelectorAll('.topbar, .status-bar, .file-pane.active .file-toolbar')).every(
            (node) => node.scrollWidth <= node.clientWidth + 1
          )
      )
    );
  };
  let created = false;
  try {
    await api('login', { token });
    await mutate('create-directory', '/tmp', path.posix.basename(folder));
    created = true;
    await mutate('create-file', folder, 'settings.yaml');
    await page.goto(baseURL);
    await waitForIdentity(page);
    await page.locator('#sessionsPanel .recent-empty').waitFor();
    await page.locator('.session-start button').first().waitFor();
    assert.equal((await api('terminals')).sessions.length, 0);
    await shot('start');
    await active.locator('.new-terminal-button').click();
    await active.locator('[data-connection=ready]').waitFor();
    const original = await pid();
    assert.ok(original);
    await dock.click();
    await page.locator('#cancelPair').click();
    await page.locator('#pairHint').waitFor({ state: 'hidden' });
    await dock.click();
    await page.locator('#pairHint').waitFor();
    await navigateFiles(page, folder);
    await page.getByRole('treeitem', { name: 'settings.yaml', exact: true }).click();
    await page.locator('.split-layout.vertical').waitFor();
    await editor.click();
    const text = 'project: WSTerm\nversion: "1.6.0"\ntheme: dark';
    await page.keyboard.insertText(text);
    await active.locator('.save-button:enabled').waitFor();
    await dock.click();
    assert.equal(await page.locator('.split-group').count(), 1);
    assert.equal(await pid(), original);
    await dock.click();
    await page.locator('.split-layout.vertical').waitFor();
    assert.equal(await editor.evaluate((el) => el.closest('.file-editor').value), text);
    const ratio = await page.locator('.split-layout').getAttribute('data-ratio');
    await shot('paired');
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 740 });
      await page.locator('#workspace.explorer-hidden').waitFor();
      assert.equal(await page.locator('.split-group:visible').count(), 1);
      const box = await save.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= width);
      assert.ok(await save.isEnabled());
      await noOverflow();
    }
    await save.tap();
    await page.waitForFunction(
      () => document.querySelector('.file-pane.active .file-message').textContent === '已保存'
    );
    assert.equal((await api('filesystem/read', { path: file })).content, text);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#sidebarToggleButton').tap();
    assert.ok(await page.locator('.workbench').evaluate((node) => node.inert));
    await page.locator('#sessionsSwitch').tap();
    await page.locator('#recentList button').tap();
    await page.locator('#workspace.explorer-hidden').waitFor();
    assert.equal(await page.locator('.file-pane').count(), 1);
    await switchTab('Terminal 1');
    await page.locator('#terminalKeys').waitFor();
    const tty = active.locator('.xterm-helper-textarea');
    await tty.pressSequentially('echo cancelled');
    const ctrl = page.locator('#terminalKeys [data-key=ctrl]');
    await ctrl.tap();
    assert.equal(await ctrl.getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('c');
    await page.waitForFunction(() => document.querySelector('.xterm-screen').textContent.includes('^C'));
    assert.equal(await ctrl.getAttribute('aria-pressed'), 'false');
    await tty.pressSequentially('printf "TTY_%s\\n" "$$"');
    await tty.press('Enter');
    await page.waitForFunction(
      (value) => document.querySelector('.xterm-screen').textContent.includes('TTY_' + value),
      original
    );
    await tty.pressSequentially('printf "PASTE_%s" ');
    await ctrl.tap();
    await tty.evaluate((node) => {
      const data = new DataTransfer();
      data.setData('text/plain', 'c');
      node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await tty.press('Enter');
    await page.waitForFunction(() => document.querySelector('.xterm-screen').textContent.includes('PASTE_c'));
    await noOverflow();
    await shot('touch');
    await switchTab('settings.yaml');
    await editor.waitFor();
    await page.setViewportSize(desktop);
    await page.locator('#sessionsPanel').waitFor();
    assert.equal(await page.locator('.split-group:visible').count(), 2);
    assert.equal(await page.locator('.split-layout').getAttribute('data-ratio'), ratio);
    assert.equal(await pid(), original);
    await dock.click();
    await active.locator('.group-options').click();
    await page.getByRole('option', { name: '将当前标签移到右侧分屏' }).click();
    await page.locator('.split-layout.horizontal').waitFor();
    await editor.waitFor();
    await page.locator('#commandButton').click();
    await page.locator('.picker-search').fill('settings.yaml');
    assert.equal(await page.locator('#pickerList').getByRole('option').count(), 1);
    await page.keyboard.press('Enter');
    await editor.click();
    assert.equal(await pid(), original);
    await page.keyboard.press('Control+End');
    await page.keyboard.insertText('-test');
    await active.locator('.save-button:enabled').waitFor();
    await active.locator('.group-options').click();
    const move = page.getByRole('option', { name: /移动到分屏/ });
    await move.waitFor();
    // Let the destination disappear while the picker is still open.
    const [session] = (await api('terminals')).sessions;
    const query = new URLSearchParams({ id: session.id, attachmentVersion: session.attachmentVersion });
    assert.ok((await context.request.delete(baseURL + '/api/terminals?' + query)).ok());
    await page.locator('.terminal-pane').waitFor({ state: 'detached' });
    await move.click();
    await page.getByText('目标分屏已关闭，请重新选择').waitFor();
    await editor.waitFor();
    const content = () => editor.evaluate((el) => el.closest('.file-editor').value);
    assert.equal(await content(), text + '-test');
    await page.getByRole('button', { name: '关闭通知' }).click();
    let pending;
    await page.route('**/api/logout', (route) => {
      pending = route;
    });
    const request = page.waitForRequest('**/api/logout');
    await page.locator('#toolsButton').click();
    await page.locator('#logoutButton').click();
    await page.getByRole('button', { name: '确认退出' }).click();
    await request;
    await page.locator('#logoutProgress').waitFor();
    assert.ok(await page.locator('.shell-page').evaluate((node) => node.inert));
    await page.keyboard.press('Control+Alt+t');
    assert.equal(await page.locator('.terminal-pane').count(), 0);
    await pending.fulfill({ status: 502 });
    await page.locator('#logoutProgress').waitFor({ state: 'hidden' });
    assert.equal(await content(), text + '-test');
    assert.equal(await page.locator('.shell-page').evaluate((node) => node.inert), false);
    assert.deepEqual(errors, []);
    console.log(
      JSON.stringify({
        ok: true,
        checks: [
          'cancel-pair',
          'dock-undock-same-pid',
          'retain-unsaved',
          'mobile-save',
          'drawer-inert',
          'recent-file',
          'one-shot-ctrl-c',
          'restore-layout',
          'split-menu',
          'quick-open',
          'paste-single-key',
          'stale-destination',
          'logout-failure'
        ]
      })
    );
  } finally {
    if (created) {
      await mutate('delete', file).catch((error) => console.error(error.message));
      await mutate('delete', folder).catch((error) => console.error(error.message));
    }
    await context.request.post(baseURL + '/api/logout').catch(() => {});
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
