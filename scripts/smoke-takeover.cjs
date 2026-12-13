'use strict';
const assert = require('node:assert/strict');
const { chromium, baseURL, token, browserOptions } = require('./browser-test-support.cjs');

async function main() {
  const browser = await chromium.launch(browserOptions);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const first = await context.newPage();
  const second = await context.newPage();
  const errors = [];
  const deletes = [];
  for (const page of [first, second]) page.on('pageerror', error => errors.push(error.message));
  first.on('request', request => {
    if (request.method() === 'DELETE' && new URL(request.url()).pathname === '/api/terminals') deletes.push(request.url());
  });
  const sessions = async () => {
    const response = await context.request.get(baseURL + '/api/terminals');
    assert.ok(response.ok());
    return (await response.json()).sessions;
  };
  const ready = page => page.waitForFunction(() => document.querySelector('#meta')?.textContent.includes(' · /'));
  try {
    await first.goto(baseURL);
    await first.getByRole('textbox', { name: '访问令牌', exact: true }).fill(token);
    await first.getByRole('button', { name: '登录', exact: true }).click();
    await first.waitForURL(url => url.pathname === '/');
    await first.getByRole('button', { name: '新建终端', exact: true }).click();
    await ready(first);
    const [original] = await sessions();
    assert.ok(original.attached);

    await second.goto(baseURL);
    await second.getByRole('button', { name: '终端会话', exact: true }).click();
    await second.getByRole('button', { name: '打开 / 接管', exact: true }).click();
    await second.getByRole('button', { name: '接管', exact: true }).click();
    await ready(second);
    await first.locator('.terminal-pane').waitFor({ state: 'detached' });
    assert.deepEqual(deletes, [], 'previous page must only dispose of its local view');
    const [current] = await sessions();
    assert.equal(current.id, original.id);
    assert.equal(current.pid, original.pid);
    assert.equal(current.attachmentVersion, original.attachmentVersion + 1);

    const endpoint = baseURL + '/api/terminals?id=' + encodeURIComponent(original.id);
    for (const suffix of ['', '&attachmentVersion=' + original.attachmentVersion]) {
      const response = await context.request.delete(endpoint + suffix);
      assert.equal(response.status(), 409, 'reject legacy and stale close requests after takeover');
    }
    const staleOpened = await first.evaluate(session => new Promise(resolve => {
      const url = new URL('/ws/terminal', location.href);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      url.searchParams.set('session', session.id);
      url.searchParams.set('attachmentVersion', String(session.attachmentVersion));
      const socket = new WebSocket(url);
      socket.onopen = () => { socket.close(); resolve(true); };
      socket.onclose = () => resolve(false);
    }), original);
    assert.equal(staleOpened, false, 'a stale reconnect must not take the terminal back');
    const terminal = second.locator('.xterm-helper-textarea');
    await terminal.focus();
    await second.keyboard.type("printf 'TAKEOVER_%s\\n' 'OK'");
    await second.keyboard.press('Enter');
    await second.waitForFunction(() => document.querySelector('.xterm-screen')?.textContent.includes('TAKEOVER_OK'));
    assert.equal((await sessions())[0].pid, original.pid);
    await second.getByRole('button', { name: '结束终端', exact: true }).click();
    await second.locator('.terminal-pane').waitFor({ state: 'detached' });
    await second.waitForFunction(async () => {
      const response = await fetch('/api/terminals', { cache: 'no-store' });
      return response.ok && (await response.json()).sessions.length === 0;
    });
    assert.deepEqual(errors, []);
    console.log('Two-page terminal takeover passed');
  } finally {
    await context.request.post(baseURL + '/api/logout').catch(() => {});
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
