'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { Readable } = require('node:stream');
const { FileService } = require('../server/build/file-service');
const { readTextFile } = require('../server/build/filesystem');

async function fixture(t, overrides = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ws-backup-index-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const config = {
    backupDir: path.join(root, 'history'),
    backupCount: 2,
    backupMaxBytes: 6,
    maxFileBytes: 4096,
    maxTransferBytes: 4096,
    ...overrides
  };
  const directory = (value) =>
    path.join(config.backupDir, crypto.createHash('sha256').update(value).digest('hex'));
  const service = new FileService(config);
  return { root, config, service, directory };
}

async function seed(directory, file, content, time, reportedSize = content.length) {
  const folder = directory(file);
  await fs.mkdir(folder, { recursive: true });
  const id = time + '-' + crypto.randomUUID();
  const metadata = { id, path: file, size: reportedSize, createdAt: new Date(time).toISOString() };
  const dataPath = path.join(folder, id + '.data');
  await fs.writeFile(dataPath, content, { mode: 0o600 });
  await fs.utimes(dataPath, new Date(time), new Date(time));
  await fs.writeFile(path.join(folder, id + '.json'), JSON.stringify(metadata), { mode: 0o600 });
  return id;
}

test('rebuilds 1.4 history in place, applying count and byte quotas to real data sizes', async (t) => {
  const { service, config, directory } = await fixture(t);
  const a = '/example-a',
    b = '/example-b';
  await seed(directory, a, 'A1', 1700000000001);
  const second = await seed(directory, a, 'A2', 1700000000002);
  const third = await seed(directory, a, 'A3', 1700000000003);
  await seed(directory, b, 'B1', 1700000000004);
  await service.reconcileBackups();
  const history = await service.backups(a);
  assert.deepEqual(
    history.map((item) => item.id),
    [third, second]
  );
  assert.equal(history[0].size, 2);
  assert.equal((await service.backupContent(a, third)).content, 'A3');
  await service.backup(b, Buffer.from('B2'));
  assert.deepEqual(
    (await service.backups(a)).map((item) => item.id),
    [third]
  );
  const restarted = new FileService(config);
  await restarted.reconcileBackups();
  await restarted.backup('/example-c', Buffer.from('C1'));
  assert.equal((await restarted.backups(a)).length, 0);
  assert.equal((await restarted.backups(b)).length, 2);
});

test('capacity includes snapshots with a corrupt recorded size even though history omits them', async (t) => {
  const { service, directory } = await fixture(t);
  const id = await seed(directory, '/a', 'AAAA', 1700000000001, 0);
  await service.reconcileBackups();
  assert.deepEqual(await service.backups('/a'), []);
  await service.backup('/b', Buffer.from('BBB'));
  await assert.rejects(fs.stat(path.join(directory('/a'), id + '.data')), { code: 'ENOENT' });
});

test('parallel saves maintain global capacity without enumerating any backup folder', async (t) => {
  const { service, root } = await fixture(t);
  await service.reconcileBackups();
  const files = Array.from({ length: 16 }, (_, i) => path.join(root, 'note-' + i));
  await Promise.all(files.map((file) => fs.writeFile(file, 'ab')));
  const read = t.mock.method(fs, 'readdir');
  const version = crypto.createHash('sha256').update('ab').digest('hex');
  await Promise.all(files.map((file) => service.write(file, 'new', version)));
  assert.equal(read.mock.callCount(), 0);
  read.mock.restore();
  const backups = (await Promise.all(files.map((file) => service.backups(file)))).flat();
  assert.equal(backups.length, 3);
  assert.equal(
    backups.reduce((n, item) => n + item.size, 0),
    6
  );
});

test(
  'reconciliation merges writes and evictions made while scanning, without holding the write queue',
  { timeout: 5000 },
  async (t) => {
    const { service } = await fixture(t);
    await service.backup('/a', Buffer.from('AAAA'));
    const [{ id }] = await service.backups('/a');
    const lstat = fs.lstat;
    let release, scanned;
    const pause = new Promise((resolve) => {
      release = resolve;
    });
    const started = new Promise((resolve) => {
      scanned = resolve;
    });
    t.mock.method(fs, 'lstat', async (...args) => {
      const stat = await lstat(...args);
      if (path.basename(args[0]) === id + '.data') {
        scanned();
        await pause;
      }
      return stat;
    });
    const refresh = service.reconcileBackups();
    assert.equal(service.reconcileBackups(), refresh);
    await started;
    try {
      await service.backup('/b', Buffer.from('BBB'));
    } finally {
      release();
    }
    await refresh;
    assert.equal((await service.backups('/a')).length, 0);
    assert.equal((await service.backups('/b')).length, 1);
    await service.backup('/c', Buffer.from('CCCC'));
    assert.equal((await service.backups('/b')).length, 0);
  }
);

test('periodic reconciliation notices out-of-band additions, missing data, and interrupted snapshots', async (t) => {
  const { service, directory } = await fixture(t);
  await service.reconcileBackups();
  const orphan = await seed(directory, '/a', 'AAAA', 1700000000001);
  await fs.unlink(path.join(directory('/a'), orphan + '.json'));
  await seed(directory, '/b', 'BBBB', 1700000000002);
  await service.reconcileBackups();
  await assert.rejects(fs.stat(path.join(directory('/a'), orphan + '.data')), { code: 'ENOENT' });
  const [{ id }] = await service.backups('/b');
  await fs.unlink(path.join(directory('/b'), id + '.data'));
  await service.reconcileBackups();
  assert.deepEqual(await service.backups('/b'), []);
  await service.backup('/c', Buffer.from('CCCCCC'));
  assert.equal((await service.backups('/c')).length, 1);
});

test('refuses both text saves and upload overwrites when a single backup cannot fit', async (t) => {
  const { service, root } = await fixture(t);
  const file = path.join(root, 'note');
  await fs.writeFile(file, 'original');
  await service.backup(file, Buffer.from('before'));
  const state = await readTextFile(file, 4096);
  await assert.rejects(service.write(file, 'new', state.version), { code: 'EFBIG' });
  const current = await service.metadata(file);
  await assert.rejects(service.upload(file, Readable.from(['new']), true, current.fingerprint), {
    code: 'EFBIG'
  });
  assert.equal(await fs.readFile(file, 'utf8'), 'original');
  const [backup] = await service.backups(file);
  assert.equal((await service.backupContent(file, backup.id)).content, 'before');
});

test('metadata or eviction failure cancels the save, cleans new files and allows retry', async (t) => {
  const { root, service, directory } = await fixture(t, { backupCount: 1 });
  const file = path.join(root, 'note');
  await fs.writeFile(file, 'old');
  const state = await readTextFile(file, 4096);
  await service.backup(file, Buffer.from('first'));
  const before = (await fs.readdir(directory(file))).sort();
  const open = fs.open;
  const fail = () => {
    throw Object.assign(new Error('Disk full'), { code: 'ENOSPC' });
  };
  const fault = t.mock.method(fs, 'open', async (...args) => {
    const handle = await open(...args);
    if (String(args[0]).endsWith('.json') && args[1] === 'wx') handle.writeFile = fail;
    return handle;
  });
  await assert.rejects(service.write(file, 'new', state.version), { code: 'ENOSPC' });
  fault.mock.restore();
  assert.deepEqual((await fs.readdir(directory(file))).sort(), before);
  const unlink = fs.unlink;
  const deny = t.mock.method(fs, 'unlink', async (name) => {
    if (path.basename(name) === before[0]) fail();
    return unlink(name);
  });
  await assert.rejects(service.write(file, 'new', state.version), { code: 'ENOSPC' });
  deny.mock.restore();
  assert.deepEqual((await fs.readdir(directory(file))).sort(), before);
  assert.equal(await fs.readFile(file, 'utf8'), 'old');
  assert.equal((await service.write(file, 'new', state.version)).content, 'new');
});

test('a failed inventory scan prevents overwrites until the index can be rebuilt', async (t) => {
  const { service, root } = await fixture(t);
  const file = path.join(root, 'note');
  await fs.writeFile(file, 'old');
  const state = await readTextFile(file, 4096);
  await service.reconcileBackups();
  const read = t.mock.method(fs, 'readdir', async () => {
    throw Object.assign(new Error('Read failure'), { code: 'EIO' });
  });
  await assert.rejects(service.reconcileBackups(), { code: 'EIO' });
  await assert.rejects(service.write(file, 'new', state.version), { code: 'EIO' });
  assert.equal(await fs.readFile(file, 'utf8'), 'old');
  read.mock.restore();
  assert.equal((await service.write(file, 'new', state.version)).content, 'new');
});

test('an indexed folder replaced by a symlink cannot redirect eviction', async (t) => {
  const { service, root, directory } = await fixture(t);
  await service.backup('/a', Buffer.from('AAAA'));
  const away = path.join(root, 'moved');
  await fs.rename(directory('/a'), away);
  const before = await fs.readdir(away);
  await fs.symlink(away, directory('/a'));
  await assert.rejects(service.backup('/b', Buffer.from('BBBB')), { code: 'ENOTDIR' });
  assert.deepEqual(await fs.readdir(away), before);
  assert.deepEqual(await service.backups('/b'), []);
});

test('disabled automatic backups preserve existing snapshots and skip maintenance', async (t) => {
  const { service, directory } = await fixture(t, { backupCount: 0 });
  const id = await seed(directory, '/a', 'original', 1700000000001);
  await service.reconcileBackups();
  await service.backup('/a', Buffer.from('ignored'));
  assert.deepEqual(
    (await service.backups('/a')).map((item) => item.id),
    [id]
  );
});

test(
  'a failed rollback invalidates an overlapping scan and forces a fresh inventory',
  { timeout: 5000 },
  async (t) => {
    const { service, config } = await fixture(t);
    await service.backup('/a', Buffer.from('AAAA'));
    const readdir = fs.readdir;
    let release, scanned;
    const pause = new Promise((resolve) => {
      release = resolve;
    });
    const started = new Promise((resolve) => {
      scanned = resolve;
    });
    const gate = t.mock.method(fs, 'readdir', async (...args) => {
      const entries = await readdir(...args);
      if (args[0] === config.backupDir) {
        scanned();
        await pause;
      }
      return entries;
    });
    const refresh = service.reconcileBackups();
    await started;
    const deny = t.mock.method(fs, 'unlink', async () => {
      throw Object.assign(new Error('Removal failed'), { code: 'EACCES' });
    });
    try {
      await assert.rejects(service.backup('/b', Buffer.from('BBBB')), { code: 'EACCES' });
    } finally {
      deny.mock.restore();
      release();
    }
    await assert.rejects(refresh, /failed rollback/);
    gate.mock.restore();
    await service.backup('/c', Buffer.from('CCCC'));
    assert.equal((await service.backups('/a')).length, 0);
    assert.equal((await service.backups('/b')).length, 0);
    assert.equal((await service.backups('/c')).length, 1);
  }
);
