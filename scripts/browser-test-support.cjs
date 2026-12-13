'use strict';
const path = require('node:path');
const { chromium } = require(process.env.WS_TERMINAL_PLAYWRIGHT_PATH || 'playwright-core');
const token = process.env.WS_TERMINAL_TEST_TOKEN || process.env.WS_TERMINAL_TOKEN;
if (!token) throw new Error('Set WS_TERMINAL_TEST_TOKEN for browser acceptance tests.');
async function openFiles(page) {
  if (!(await page.locator('#fileExplorer').isVisible())) await page.locator('#sidebarToggleButton').click();
  if (!(await page.locator('#filesPanel').isVisible())) await page.locator('#filesSwitch').click();
}
async function editPath(page) {
  await openFiles(page);
  if (!(await page.locator('#pathInput').isVisible())) await page.locator('#editPathButton').click();
}
async function navigateFiles(page, path) {
  await editPath(page);
  await page.locator('#pathInput').fill(path);
  await page.getByRole('button', { name: '跳转目录', exact: true }).click();
}
async function openTools(page) {
  if (!(await page.locator('#toolsMenu').isVisible())) await page.locator('#toolsButton').click();
}
async function openSettings(page) {
  if (await page.locator('#settingsButton').isVisible()) await page.locator('#settingsButton').click();
  else {
    await openTools(page);
    await page.locator('#compactSettings').click();
  }
}
async function endTab(page, name) {
  await page.getByRole('button', { name: '关闭 ' + name, exact: true }).click();
  const dialog = page.locator('#utilityDialog');
  await dialog.getByRole('button', { name: '结束进程', exact: true }).click();
  await dialog.getByRole('button', { name: '确认结束', exact: true }).click();
}
module.exports = {
  openFiles,
  editPath,
  navigateFiles,
  openTools,
  openSettings,
  endTab,
  chromium,
  token,
  async waitForIdentity(page) {
    const user = process.env.WS_TERMINAL_TEST_USER || 'root';
    await page.waitForFunction(
      (expected) => document.querySelector('#nodeIdentity')?.textContent.split(' · ').includes(expected),
      user
    );
  },
  baseURL: process.env.WS_TERMINAL_TEST_URL || 'http://127.0.0.1:8002',
  outputFolder: process.env.WS_TERMINAL_QA_DIR || path.resolve(__dirname, '../test-results'),
  browserOptions: {
    headless: true,
    ...(process.env.WS_TERMINAL_BROWSER_PATH ? { executablePath: process.env.WS_TERMINAL_BROWSER_PATH } : {})
  }
};
