'use strict';
const assert = require('node:assert/strict');
const { chromium, baseURL, token, browserOptions, waitForIdentity, openTools } = require('./browser-test-support.cjs');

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
  const ready = page => page.locator('.tab-item[data-connection="ready"]').waitFor();
  // Simulate a slow PTY attachment on a healthy WebSocket.
  const holdReady = () => {
    const Native = window.WebSocket;
    window.inputs = [];
    window.WebSocket = class extends Native {
      constructor(...args) {
        super(...args);
        let held = false;
        this.addEventListener('message', event => {
          if (held || JSON.parse(event.data).type !== 'ready') return;
          held = true;
          event.stopImmediatePropagation();
          const data = event.data;
          window.dropSocket = () => { window.finishAttach = null; this.close(); };
          window.finishAttach = () => this.dispatchEvent(new MessageEvent('message', { data }));
        });
      }
      send(raw) {
        if (JSON.parse(raw).type === 'input') window.inputs.push(raw);
        return super.send(raw);
      }
    };
  };
  await first.addInitScript(holdReady);
  await second.addInitScript(holdReady);
  try {
    await first.goto(baseURL);
    await first.getByRole('textbox', { name: '访问令牌', exact: true }).fill(token);
    await first.getByRole('button', { name: '登录', exact: true }).click();
    await first.waitForURL(url => url.pathname === '/');
    await first.locator('.new-terminal-button').click();
    await first.waitForFunction(() => window.finishAttach != null);
    await first.locator('.terminal-notice').filter({ hasText: /只读/ }).waitFor();
    await first.locator('.tab-item.active .tab-close').click();
    await first.locator('#utilityDialog').getByRole('button', { name: '暂时断开', exact: true }).waitFor();
    assert.equal(await first.getByRole('button', { name: '结束进程', exact: true }).count(), 0);
    await first.locator('#utilityDialog').getByRole('button', { name: '取消', exact: true }).click();
    await first.locator('.xterm-helper-textarea').focus();
    await first.keyboard.press('x');
    await first.evaluate(() => window.finishAttach());
    await ready(first);
    assert.deepEqual(await first.evaluate(() => window.inputs), [], 'pre-ready input must be dropped');
    const [original] = await sessions();
    assert.ok(original.attached);

    await second.goto(baseURL);
    await waitForIdentity(second);
    await openTools(second);
    await second.locator('#logoutButton').click();
    await second.locator('#utilityDialog').getByRole('button', { name: '确认退出', exact: true }).waitFor();
    assert.ok((await second.locator('#utilityBody').textContent()).includes(String(original.pid)));
    await second.locator('#utilityDialog').getByRole('button', { name: '取消', exact: true }).click();
    await second.getByRole('button', { name: '终端会话', exact: true }).click();
    const dialogButton = name => second.locator('#utilityDialog').getByRole('button', { name, exact: true });
    await dialogButton('接管').click();
    await dialogButton('取消').click();
    assert.equal((await sessions())[0].attachmentVersion, original.attachmentVersion);
    await second.locator('#sessionList').getByRole('button', { name: /接管终端/ }).click();
    await dialogButton('确认接管').click();
    await second.waitForFunction(() => window.finishAttach != null);
    // A takeover in flight hasn't received its new attachment version yet.
    await second.locator('.tab-item.active .tab-close').click();
    await dialogButton('暂时断开').waitFor();
    assert.equal(await dialogButton('结束进程').count(), 0);
    await dialogButton('取消').click();
    await second.locator('#sessionsButton').click();
    await dialogButton('定位').waitFor();
    assert.equal(await dialogButton('结束').count(), 0);
    await dialogButton('定位').click();
    await second.evaluate(() => window.finishAttach());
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
    await second.evaluate(() => window.dropSocket());
    await second.locator('.terminal-notice').filter({ hasText: /只读/ }).waitFor();
    await second.waitForFunction(() => window.finishAttach != null);
    await terminal.focus();
    await second.keyboard.press('x');
    await second.evaluate(() => window.finishAttach());
    await ready(second);
    assert.deepEqual(await second.evaluate(() => window.inputs), [], 'reconnect must never replay input');
    const [resumed] = await sessions();
    assert.equal(resumed.pid, original.pid);
    assert.equal(resumed.attachmentVersion, current.attachmentVersion + 1);
    await terminal.focus();
    await second.keyboard.type("printf 'TAKEOVER_%s\\n' 'OK'");
    await second.keyboard.press('Enter');
    await second.waitForFunction(() => document.querySelector('.xterm-screen')?.textContent.includes('TAKEOVER_OK'));
    assert.equal((await sessions())[0].pid, original.pid);
    // A failed close request must not make a running terminal disappear or send a second close via WS.
    const close = async () => {
      await second.locator('.terminal-pane.active').waitFor();
      await second.locator('.tab-item.active .tab-close').click();
      await dialogButton('结束进程').click();
      await dialogButton('确认结束').click();
    };
    await second.route('**/api/terminals?*', route => route.fulfill({
      status: 503, json: { error: '模拟结束失败' }
    }));
    await close();
    await second.locator('#notifications').getByText(/模拟结束失败/).waitFor();
    const [stillRunning] = await sessions();
    assert.equal(stillRunning.id, current.id);
    assert.ok(stillRunning.attached);
    assert.equal(await second.locator('.terminal-pane.active').count(), 1);
    await second.unroute('**/api/terminals?*');
    await close();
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
