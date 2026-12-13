'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { chromium, baseURL, token, browserOptions } = require('./browser-test-support.cjs');

async function main() {
  const browser = await chromium.launch(browserOptions);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  const dir = '/tmp/ws-terminal-documents-' + randomUUID();
  const path = name => dir + '/' + name;
  const post = async (method, data) => {
    const response = await context.request.post(baseURL + '/api/filesystem/' + method, { data });
    assert.ok(response.ok(), method + ' returned ' + response.status());
    return response.json();
  };
  const read = name => post('read', { path: path(name) });
  const button = name => page.getByRole('button', { name, exact: true });
  const editor = page.locator('.file-pane.active > .file-editor .cm-content');
  const message = text => page.waitForFunction(value => document.querySelector('.file-pane.active .file-message')?.textContent.includes(value), text);
  const tree = name => page.getByRole('treeitem', { name, exact: true });
  const open = async name => {
    await page.getByLabel('目录路径', { exact: true }).fill(dir);
    await button('跳转目录').click();
    await tree(name).click();
    await editor.waitFor();
  };
  const drafts = async () => {
    const vault = await page.evaluate(() => localStorage.getItem('ws-terminal-draft-vault'));
    const response = await context.request.get(baseURL + '/api/drafts', { headers: { 'X-Draft-Vault': vault } });
    return (await response.json()).items;
  };
  let release;
  try {
    await page.goto(baseURL);
    await page.getByRole('textbox', { name: '访问令牌', exact: true }).fill(token);
    await button('登录').click();
    await page.waitForURL(url => url.pathname === '/');
    await post('mutate', { operation: 'create-directory', path: '/tmp', name: dir.split('/').pop() });
    const original = await post('save-as', { path: path('note.conf'), content: 'original\n' });
    const csv = '\uFEFFid,value\r\n1,"hello\nworld"\r\n2,last\r\n';
    await post('save-as', { path: path('mixed.csv'), content: csv });
    await open('note.conf');
    await button('短期草稿').click();
    await page.getByRole('checkbox', { name: '加密草稿自动备份' }).check();
    await button('关闭窗口').click();
    await editor.fill('local');
    await message('加密草稿已备份');
    await post('write', { path: path('note.conf'), content: 'newer\n', expectedVersion: original.version });
    await page.reload();
    await button('恢复草稿').click();
    await message('草稿基于旧版本');
    const backedUp = page.waitForResponse(res => res.url().endsWith('/api/drafts') && res.request().method() === 'PUT');
    await editor.fill('local-edited');
    assert.ok((await backedUp).ok());
    assert.equal((await drafts())[0].baseVersion, original.version);
    await editor.press('Control+s');
    await message('请比较并合并');
    await button('保存全部').click();
    await page.locator('.operation-result.error').waitFor();
    await button('关闭窗口').click();
    await button('关闭 note.conf').click();
    await button('保存并关闭').click();
    assert.equal((await read('note.conf')).content, 'newer\n');
    assert.equal((await drafts())[0].content, 'local-edited\n');

    await button('比较并合并').click();
    await page.locator('.merge-workspace .cm-content').last().fill('newer\nlocal-edited');
    await button('采用合并结果').click();
    const hold = new Promise(resolve => { release = resolve; });
    const intercepted = page.waitForRequest('**/api/filesystem/write');
    await page.route('**/api/filesystem/write', async route => { await hold; await route.continue(); }, { times: 1 });
    await editor.press('Control+s');
    await intercepted;
    assert.ok(await button('重新读取文件').isDisabled());
    await page.getByLabel('目录路径', { exact: true }).fill(dir);
    await button('跳转目录').click();
    await tree('note.conf').click({ button: 'right' });
    await page.getByRole('menuitem', { name: '重命名', exact: true }).click();
    await page.locator('#entryNameInput').fill('renamed.conf');
    await page.locator('#entryForm button[type=submit]').click();
    await page.locator('#entryDialogError').filter({ hasText: '相关文件正在' }).waitFor();
    await page.locator('#entryCancelButton').click();
    release();
    await message('已保存');
    assert.equal((await read('note.conf')).content, 'newer\nlocal-edited\n');

    await editor.fill('keep-local');
    await message('加密草稿已备份');
    await page.route('**/api/filesystem/write', route => route.fulfill({ json: original }), { times: 1 });
    await editor.press('Control+s');
    await message('未能确认保存结果');
    assert.equal(await editor.textContent(), 'keep-local');
    assert.equal((await drafts())[0].content, 'keep-local\n');

    // Two pages now share a vault. Only the page that owns the current revision can remove it.
    const second = await context.newPage();
    second.on('pageerror', error => errors.push(error.message));
    await second.goto(baseURL);
    await second.getByRole('button', { name: '恢复草稿', exact: true }).click();
    await second.locator('.file-pane.active > .file-editor .cm-content').fill('other-window');
    await second.locator('.file-message').filter({ hasText: '加密草稿已备份' }).waitFor();
    const removed = page.waitForResponse(res => res.url().includes('/api/drafts?') && res.request().method() === 'DELETE');
    await editor.press('Control+s');
    await message('已保存');
    assert.equal((await removed).status(), 409);
    assert.equal((await read('note.conf')).content, 'keep-local\n');
    assert.equal((await drafts())[0].content, 'other-window\n');
    await second.close();
    await button('关闭 note.conf').click();

    await open('mixed.csv');
    await editor.press('Control+Shift+s');
    await page.getByLabel('新文件的完整路径', { exact: true }).fill(path('copy.csv'));
    await button('确认').click();
    await message('已另存为');
    assert.equal((await read('copy.csv')).content, csv);
    await editor.fill('id,value\n1,"hello\nworld"\n2,updated');
    await editor.press('Control+s');
    await message('已保存');
    assert.equal((await read('copy.csv')).content, csv.replace('last', 'updated'));
    assert.deepEqual(errors, []);
    console.log('Document recovery, cross-window revisions, guarded saves, rename and mixed CSV checks passed');
  } finally {
    release?.();
    const vault = await page.evaluate(() => localStorage.getItem('ws-terminal-draft-vault')).catch(() => null);
    await page.close();
    if (vault) await context.request.delete(baseURL + '/api/drafts', { headers: { 'X-Draft-Vault': vault } }).catch(() => {});
    for (const name of ['copy.csv', 'mixed.csv', 'renamed.conf', 'note.conf']) {
      await post('mutate', { operation: 'delete', path: path(name) }).catch(() => {});
    }
    await post('mutate', { operation: 'delete', path: dir }).catch(() => {});
    await context.request.post(baseURL + '/api/logout').catch(() => {});
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
