'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DirectoryCache } = require('../server/build/directory-cache');
const { createEntry, deleteEntry, listDirectory, renameEntry } = require('../server/build/filesystem');

function fixture(t, files = ['a', 'b', 'c', '.a']) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-directory-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const name of files) fs.writeFileSync(path.join(root, name), name);
  return root;
}

function cacheFixture(t, budget, files) {
  const diskPath = fixture(t, files);
  const read = t.mock.method(fs, 'readdirSync');
  let now = 0;
  const cache = new DirectoryCache(
    {
      maxBytes: 1024 * 1024,
      maxEntries: 100,
      maxSnapshots: 10,
      ttlMs: 100,
      ...budget
    },
    () => now
  );
  return {
    scans: () => read.mock.callCount(),
    tick: (ms) => {
      now += ms;
    },
    list: (query = '', showHidden = false, options = {}, invalidated) =>
      cache.list(
        {
          diskPath,
          directoryPath: '/docs/',
          showHidden,
          limit: 1,
          options: { query, ...options }
        },
        invalidated
      )
  };
}

test('one normalized query snapshot serves independent pages until its absolute TTL', (t) => {
  const { list, tick, scans } = cacheFixture(t, {}, ['aa', 'ab', 'b', '.a']);
  const first = list(' A ');
  const serialized = JSON.stringify([
    '/docs/',
    false,
    'a',
    [
      ['aa', 'file'],
      ['ab', 'file']
    ]
  ]);
  assert.equal(first.revision, crypto.createHash('sha256').update(serialized).digest('hex'));
  first.entries[0].name = 'modified by caller';
  tick(90);
  const next = list('a', false, { offset: '1', revision: first.revision });
  assert.equal(next.entries[0].name, 'ab');
  assert.equal(list('a').entries[0].name, 'aa');
  assert.equal(scans(), 1);
  assert.equal(list('a', true).total, 3);
  assert.equal(list('b').total, 2);
  assert.equal(scans(), 3);
  tick(10);
  list('a');
  assert.equal(scans(), 4);
  list('b');
  assert.equal(scans(), 4);
});

test('invalidating a changed directory removes all hidden and query variants', (t) => {
  const { list, scans } = cacheFixture(t);
  list('a');
  list('b', true);
  list('b', true, {}, new Set(['/other']));
  assert.equal(scans(), 2);
  list('a', false, {}, new Set(['/docs']));
  list('b', true);
  assert.equal(scans(), 4);
  list('a', false, {}, null);
  assert.equal(scans(), 5);
});

test('LRU eviction enforces the aggregate entry budget and skips oversized listings', (t) => {
  const { list, scans } = cacheFixture(t, { maxEntries: 2 });
  list('a');
  list('b');
  list('a');
  list('c');
  list('a');
  assert.equal(scans(), 3);
  list('b');
  assert.equal(scans(), 4);
  list(); // Oversized snapshots can still be paged, without evicting smaller cached results.
  list();
  list('b');
  assert.equal(scans(), 6);
});

test('long file names count towards the aggregate byte budget', (t) => {
  const { list, scans } = cacheFixture(t, { maxBytes: 2100 }, ['a'.repeat(240), 'b'.repeat(240)]);
  list('a');
  list('a');
  assert.equal(scans(), 1);
  list('b');
  list('a');
  assert.equal(scans(), 3);
});

test('empty query results are bounded by snapshot count', (t) => {
  const { list, scans } = cacheFixture(t, { maxSnapshots: 2 });
  for (const term of ['x', 'y', 'z', 'x']) assert.equal(list(term).total, 0);
  assert.equal(scans(), 4);
});

test(
  'worker refreshes page sizes, detects external changes and protects cross-page revisions',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = fixture(t);
    const first = await listDirectory(root, 1);
    const next = { offset: first.nextOffset, revision: first.revision };
    fs.writeFileSync(path.join(root, 'b'), 'edited');
    const second = await listDirectory(root, 1, false, next);
    assert.equal(second.entries[0].size, 6);
    assert.equal(second.revision, first.revision);
    fs.writeFileSync(path.join(root, 'd'), 'new');
    fs.utimesSync(root, 1, 1); // Avoid relying on subsecond mtime resolution.
    await assert.rejects(listDirectory(root, 1, false, next), { code: 'ESTALE' });
    const before = await listDirectory(root, 1);
    assert.equal(before.total, 4);
    const created = await createEntry(root, 'docs', 'directory');
    const after = await listDirectory(root, 1);
    assert.equal(after.entries[0].type, 'directory');
    assert.notEqual(before.revision, after.revision);
    const renamed = await renameEntry(created.path, 'new-docs');
    assert.equal((await listDirectory(root, 1)).entries[0].name, 'new-docs');
    await deleteEntry(renamed.newPath);
    assert.equal((await listDirectory(root, 1)).revision, before.revision);
  }
);

test(
  'worker propagates errors and bounds simultaneous requests without poisoning later reads',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = fixture(t);
    await assert.rejects(listDirectory(path.join(root, 'missing'), 1), { code: 'ENOENT' });
    await assert.rejects(listDirectory(root, 1, false, { offset: -1 }), { code: 'EINVAL' });
    const results = await Promise.allSettled(Array.from({ length: 24 }, () => listDirectory(root, 1)));
    const rejected = results.filter((item) => item.status === 'rejected');
    assert.equal(rejected.length, 8);
    for (const item of rejected) assert.equal(item.reason.statusCode, 429);
    assert.equal((await listDirectory(root, 1)).total, 3);
  }
);
