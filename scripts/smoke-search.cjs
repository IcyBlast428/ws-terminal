'use strict';
// Run against a disposable server with a bash PTY.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {
  chromium,
  baseURL,
  token,
  browserOptions,
  waitForIdentity,
  outputFolder
} = require('./browser-test-support.cjs');

async function main() {
  await fs.mkdir(outputFolder, { recursive: true });
  const browser = await chromium.launch(browserOptions);
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, hasTouch: true });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  let inputs = 0;
  page.on('websocket', (socket) =>
    socket.on('framesent', ({ payload }) => {
      if (JSON.parse(String(payload)).type === 'input') inputs++;
    })
  );
  await page.addInitScript(() => {
    window.clipboardWrites = 0;
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async () => window.clipboardWrites++ }
    });
  });

  const tty = page.locator('.terminal-pane.active .xterm-helper-textarea');
  const screen = (hasText) => page.locator('.xterm-screen').filter({ hasText }).waitFor();
  const bar = page.locator('.terminal-search');
  const input = bar.locator('input');
  const count = (hasText) => bar.getByRole('status').filter({ hasText }).waitFor();
  const bottom = page.locator('.terminal-bottom');
  const command = async (text) => {
    await tty.pressSequentially(text);
    await tty.press('Enter');
  };
  try {
    assert.ok((await context.request.post(baseURL + '/api/login', { data: { token } })).ok());
    await page.goto(baseURL);
    await waitForIdentity(page);
    await page.locator('.new-terminal-button').click();
    await page.locator('[data-connection=ready]').waitFor();
    await command(
      "for n in 1 2 3; do printf 'Target_%s\\n' term$n; seq 1 80; done; printf 'target_%s\\n' term4"
    );
    await screen('target_term4');
    const before = inputs;
    await tty.press('Control+Shift+f');
    await input.waitFor();
    assert.ok(await input.evaluate((node) => document.activeElement === node));
    await page.keyboard.type('Target_term');
    await count('1/4');
    await screen('Target_term1');
    await bottom.waitFor();
    await page.locator('.terminal-match-active').waitFor();
    await page.locator('.terminal-host').dispatchEvent('pointerup', { button: 0 });
    await input.press('Enter');
    await count('2/4');
    await screen('Target_term2');
    await input.press('Shift+Enter');
    await count('1/4');
    await screen('Target_term1');
    await bar.getByRole('button', { name: '区分大小写' }).click();
    await count('1/3');
    await page.screenshot({ path: path.join(outputFolder, 'terminal-search.png') });
    await input.fill('NO_MATCH_170');
    await count('无结果');
    await input.press('Escape');
    await bar.waitFor({ state: 'hidden' });
    assert.ok(await tty.evaluate((node) => document.activeElement === node));
    assert.equal(inputs, before);
    assert.equal(await page.evaluate(() => window.clipboardWrites), 0);
    assert.ok(
      await page.evaluate(() => !JSON.stringify([localStorage, sessionStorage]).includes('NO_MATCH_170'))
    );
    await bottom.click();
    await screen('target_term4');
    await bottom.waitFor({ state: 'hidden' });

    await command("printf 'WAIT_%s\\n' now; sleep 2; printf 'FRESH_%s\\n' output");
    await screen('WAIT_now');
    await page.locator('.xterm-screen').hover();
    await page.mouse.wheel(0, -1200);
    await bottom.waitFor();
    await bottom.filter({ hasText: '有新输出' }).locator('span:visible').waitFor();
    assert.ok(await tty.evaluate((node) => document.activeElement === node));
    assert.ok(!(await page.locator('.xterm-screen').textContent()).includes('FRESH_output'));
    await bottom.click();
    await screen('FRESH_output');
    await bottom.waitFor({ state: 'hidden' });

    await page.setViewportSize({ width: 320, height: 700 });
    await page.locator('#terminalKeys').waitFor();
    const mobileInputs = inputs;
    await page.locator('.group-find').tap();
    await input.fill('Target_term');
    await count('1/4');
    assert.ok(!(await page.locator('#terminalKeys').isVisible()));
    await bar.getByRole('button', { name: /下一个匹配项/ }).tap();
    await count('2/4');
    assert.ok(
      await bar.evaluate(
        (node) => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth
      )
    );
    await page.screenshot({ path: path.join(outputFolder, 'terminal-search-mobile.png') });
    await bar.getByRole('button', { name: /关闭查找/ }).tap();
    await bar.waitFor({ state: 'hidden' });
    await page.locator('.terminal-match').waitFor({ state: 'detached' });
    await page.locator('#terminalKeys').waitFor();
    assert.equal(inputs, mobileInputs);

    await bottom.tap();
    await screen('FRESH_output');
    // End the ASCII run on a column boundary so the Chinese marker starts a
    // new display row on the same logical line. Keep the marker out of the echo.
    const columns = Number.parseInt(await page.locator('#shellDetails').textContent(), 10);
    assert.ok(columns > 0);
    const length = Math.ceil(130000 / columns) * columns;
    await command(
      "printf '%" +
        length +
        "s' '' | tr ' ' x; printf '\\345\\214\\227\\344\\272\\254\\n'; " +
        "seq 1 80; printf 'TAIL_%s\\n' ready"
    );
    await screen('TAIL_ready');
    const longLineInputs = inputs;
    await page.locator('.group-find').tap();
    await input.fill('北京');
    await count(/^1\/1$/);
    await screen('北京');
    await bottom.waitFor();
    await input.fill('xxxx北京不存在');
    await count('无结果');
    await input.fill('xxxx北京');
    await count(/^1\/1$/);
    await screen('北京');
    await input.press('Escape');
    await bar.waitFor({ state: 'hidden' });
    await bottom.tap();
    await screen('TAIL_ready');
    await bottom.waitFor({ state: 'hidden' });
    assert.equal(inputs, longLineInputs);
    assert.deepEqual(errors, []);
    console.log(
      JSON.stringify({
        ok: true,
        checks: [
          'scrollback-search',
          'navigation',
          'case-sensitive',
          'empty-result',
          'no-input-or-copy',
          'unread-output',
          'follow-bottom',
          'mobile-search',
          'long-line-cjk',
          'wrapped-match',
          'long-line-no-match'
        ]
      })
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
