'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  queryFile,
  postFile,
  previewBytes,
  downloadUrl,
  backupDownloadUrl,
  listDrafts,
  putDraft,
  deleteDrafts
} = require('./build/filesystem-api');
const { onSessionExpired } = require('./build/http');
const { normalizePath, dirname, basename } = require('./build/paths');

const path = '/资料/a + #?%=1.txt';

function mockRequests(t, respond = () => Response.json({ ok: true })) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url: new URL(url, 'http://localhost'), ...init });
    return respond();
  });
  return requests;
}

test('file queries, downloads and previews preserve literal paths and paging cursors', async (t) => {
  const requests = mockRequests(t);
  const signal = new AbortController().signal;
  await queryFile('list', { path, query: 'a+b', hidden: '1', offset: '25', revision: '#1' }, signal);
  await queryFile('backup', { path, id: 'a&b' });
  await previewBytes(path, signal);
  assert.deepEqual(
    requests.map((r) => r.url.pathname),
    ['/api/filesystem/list', '/api/filesystem/backup', '/api/filesystem/preview']
  );
  for (const { url, cache } of requests) {
    assert.equal(url.searchParams.get('path'), path);
    assert.equal(cache, 'no-store');
  }
  assert.equal(requests[0].url.searchParams.get('query'), 'a+b');
  assert.equal(requests[0].url.searchParams.get('revision'), '#1');
  assert.equal(requests[0].url.searchParams.get('offset'), '25');
  assert.equal(requests[1].url.searchParams.get('id'), 'a&b');
  assert.equal(requests[0].signal, signal);
  assert.equal(requests[2].signal, signal);
  const backup = new URL(backupDownloadUrl(path, 'a&b'), 'http://localhost');
  assert.equal(backup.pathname, '/api/filesystem/backup-download');
  assert.deepEqual(Object.fromEntries(backup.searchParams), { path, id: 'a&b' });
  assert.equal(new URL(downloadUrl(path), 'http://localhost').searchParams.get('path'), path);
});

test('HTTP file writes carry the original contents and version with no terminal dependency', async (t) => {
  const requests = mockRequests(t);
  const content = '\uFEFFabc\r\ndef\n';
  const expectedVersion = 'a'.repeat(64);
  const bodies = {
    read: { path },
    write: { path, content, expectedVersion },
    'save-as': { path, content },
    restore: { path, expectedVersion, id: '123' },
    mutate: { path, operation: 'rename', name: '新文件' },
    batch: { paths: [path], operation: 'move', destination: '/tmp' }
  };
  for (const [operation, body] of Object.entries(bodies)) {
    await postFile(operation, body);
    const sent = requests.at(-1);
    assert.equal(sent.url.pathname, '/api/filesystem/' + operation);
    assert.equal(sent.method, 'POST');
    assert.equal(sent.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(sent.body), body);
  }
});

test('draft vault stays in headers and deleting a single draft requires its revision', async (t) => {
  const requests = mockRequests(t);
  const vault = 'v'.repeat(64);
  const draft = { path, content: 'x', expectedRevision: 'previous', baseVersion: 'abc' };
  await listDrafts(vault);
  await putDraft(vault, draft);
  await deleteDrafts(vault, { path, revision: 'previous' });
  await deleteDrafts(vault);
  for (const sent of requests) {
    assert.equal(sent.headers['X-Draft-Vault'], vault);
    assert.equal(sent.url.href.includes(vault), false);
  }
  assert.deepEqual(JSON.parse(requests[1].body), draft);
  assert.equal(requests[1].method, 'PUT');
  assert.equal(requests[2].url.searchParams.get('path'), path);
  assert.equal(requests[2].headers['X-Draft-Revision'], 'previous');
  assert.equal(requests[2].method, 'DELETE');
  assert.equal(requests[3].url.search, '');
  assert.equal(requests[3].headers['X-Draft-Revision'], undefined);
});

test('only unauthorized replies prompt login for file and preview requests', async (t) => {
  let status = 409;
  let prompts = 0;
  onSessionExpired(() => {
    prompts++;
  });
  t.after(() => onSessionExpired(undefined));
  mockRequests(t, () => Response.json({ error: 'conflict' }, { status }));
  await assert.rejects(postFile('read', { path }), { status: 409, message: 'conflict' });
  assert.equal(prompts, 0);
  status = 401;
  await assert.rejects(queryFile('stat', { path }), { status: 401 });
  await assert.rejects(previewBytes(path, new AbortController().signal), { status: 401 });
  assert.equal(prompts, 2);
});

test('file requests distinguish cancellation from a lost connection', async (t) => {
  const controller = new AbortController();
  controller.abort();
  mockRequests(t, () => {
    throw controller.signal.reason;
  });
  await assert.rejects(queryFile('stat', { path }, controller.signal), { name: 'AbortError' });
  t.mock.restoreAll();
  mockRequests(t, () => {
    throw new TypeError('offline');
  });
  await assert.rejects(postFile('read', { path }), { kind: 'network' });
});

test('workbench path navigation stays absolute at the root', () => {
  assert.equal(normalizePath('/a/../../b//./'), '/b');
  assert.equal(normalizePath('relative'), '');
  assert.equal(dirname('/'), '/');
  assert.equal(dirname(path), '/资料');
  assert.equal(basename(path), 'a + #?%=1.txt');
});
