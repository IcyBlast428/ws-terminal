'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const { appendFileSync, truncateSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable, Writable } = require('node:stream');
const { FileService } = require('../server/build/file-service');
const { createHttpHandler } = require('../server/build/http-router');
const { readConfig } = require('../server/build/config');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ws-backup-download-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const config = {
    ...readConfig(['node', 'server'], { WS_TERMINAL_TOKEN: 'test-token-at-least-24-characters' }),
    backupDir: path.join(root, 'backups'),
    backupCount: 8,
    backupMaxBytes: 1024 * 1024,
    maxFileBytes: 4096,
    maxTransferBytes: 256 * 1024
  };
  const service = new FileService(config);
  const limiter = { active: 0, maximum: 1 };
  const handler = createHttpHandler({
    config,
    fileService: service,
    filesystemLimiter: limiter,
    auth: { verifyRequest: (req) => req.authenticated }
  });
  const file = path.join(root, "笔记 (1)'*.bin");
  const folder = path.join(config.backupDir, crypto.createHash('sha256').update(file).digest('hex'));
  async function download(
    id,
    { value = file, authenticated = true, origin = 'http://localhost', onHeaders, write } = {}
  ) {
    const params = new URLSearchParams({ path: value });
    if (id !== undefined) params.set('id', id);
    const req = Object.assign(Readable.from([]), {
      method: 'GET',
      url: '/api/filesystem/backup-download?' + params,
      authenticated,
      headers: { host: 'localhost', origin },
      socket: { remoteAddress: '127.0.0.1' }
    });
    const chunks = [];
    const res = Object.assign(
      new Writable({
        write:
          write ||
          ((chunk, _encoding, done) => {
            chunks.push(chunk);
            done();
          })
      }),
      {
        setHeader() {},
        writeHead(status, headers) {
          this.status = status;
          this.headers = headers;
          this.headersSent = true;
          onHeaders?.();
        }
      }
    );
    await handler(req, res);
    return {
      status: res.status,
      headers: res.headers,
      body: Buffer.concat(chunks),
      chunks,
      error: res.errored
    };
  }
  return { config, service, file, folder, limiter, download };
}

test('new and legacy history distinguish editable text from binary or oversized copies', async (t) => {
  const { service, file, folder, config } = await fixture(t);
  const cases = [
    [Buffer.from('\ufeffhello\r\n'), true],
    [Buffer.alloc(0), true],
    [Buffer.from([0xc3, 0x28]), false],
    [Buffer.from('x\0y'), false],
    [Buffer.alloc(config.maxFileBytes, 65), true],
    [Buffer.alloc(config.maxFileBytes + 1, 65), false]
  ];
  await fs.writeFile(file, cases[0][0]);
  for (let i = 0; i < cases.length; i++) {
    const state = await service.metadata(file);
    await service.upload(file, Readable.from([cases[i + 1]?.[0] ?? 'new']), true, state.fingerprint);
  }
  const items = (await service.backups(file)).reverse();
  assert.deepEqual(
    items.map((item) => item.text),
    cases.map(([, expected]) => expected)
  );
  for (const [index, item] of items.entries()) {
    const name = path.join(folder, item.id + '.json');
    const meta = JSON.parse(await fs.readFile(name, 'utf8'));
    assert.equal(meta.text, item.text);
    delete meta.text;
    await fs.writeFile(name, JSON.stringify(meta));
    const [bytes, editable] = cases[index];
    if (editable) assert.equal((await service.backupContent(file, item.id)).content, bytes.toString());
    else
      await assert.rejects(service.restore(file, item.id, ''), {
        code: bytes.length > config.maxFileBytes ? 'EFBIG' : 'EILSEQ'
      });
  }
  assert.deepEqual((await service.backups(file)).reverse(), items);
  assert.equal(await fs.readFile(file, 'utf8'), 'new');
});

test('authenticated backup downloads stream exact bytes with an encoded filename and obey the request budget', async (t) => {
  const { service, config, file, download, limiter } = await fixture(t);
  const bytes = crypto.randomBytes(config.maxTransferBytes);
  await service.backup(file, bytes);
  const [{ id }] = await service.backups(file);
  assert.equal((await download(id, { authenticated: false })).status, 401);
  assert.equal((await download(id, { origin: 'https://invalid.example' })).status, 403);
  limiter.active++;
  assert.equal((await download(id)).status, 429);
  limiter.active--;
  const response = await download(id);
  assert.equal(response.status, 200);
  assert.equal(
    response.headers['Content-Disposition'],
    "attachment; filename*=UTF-8''%E7%AC%94%E8%AE%B0%20%281%29%27%2A.bin"
  );
  assert.equal(response.headers['Content-Type'], 'application/octet-stream');
  assert.equal(response.headers['Cache-Control'], 'no-store');
  assert.equal(response.headers['Content-Length'], bytes.length);
  assert.ok(response.chunks.length > 1);
  assert.deepEqual(response.body, bytes);
  await service.backup(file, Buffer.alloc(0));
  const [empty] = await service.backups(file);
  const zero = await download(empty.id);
  assert.equal(zero.status, 200);
  assert.equal(zero.headers['Content-Length'], 0);
  assert.equal(zero.body.length, 0);
  config.maxTransferBytes--;
  assert.equal((await download(id)).status, 413);
  assert.equal(limiter.active, 0);
});

test('backup downloads reject missing, mismatched, malformed or oversized metadata and stale sizes', async (t) => {
  const { service, file, folder, download, limiter } = await fixture(t);
  await service.backup(file, Buffer.from('text'));
  const [item] = await service.backups(file);
  assert.equal(item.text, true);
  for (const id of [undefined, '', '../backup', '1-123', item.id + '.data'])
    assert.equal((await download(id)).status, 400);
  assert.equal((await download(item.id, { value: 'relative' })).status, 400);
  assert.equal((await download(item.id, { value: file + '-mismatch' })).status, 404);
  const meta = path.join(folder, item.id + '.json');
  await fs.unlink(meta);
  assert.equal((await download(item.id)).status, 404);
  for (const invalid of [
    '{',
    'x'.repeat(65537),
    JSON.stringify({ ...item, path: '/elsewhere' }),
    JSON.stringify({ ...item, id: 'other' })
  ]) {
    await fs.writeFile(meta, invalid);
    assert.equal((await download(item.id)).status, 400);
    await assert.rejects(service.backupContent(file, item.id), { code: 'EINVAL' });
  }
  await fs.writeFile(meta, JSON.stringify({ ...item, size: 0 }));
  assert.equal((await download(item.id)).status, 409);
  assert.deepEqual(await service.backups(file), []);
  assert.equal(limiter.active, 0);
});

test('downloads never follow a symlink in snapshot names or their hash folder', async (t) => {
  const { service, file, folder, download } = await fixture(t);
  await service.backup(file, Buffer.from('text'));
  const [{ id }] = await service.backups(file);
  for (const name of [id + '.data', id + '.json']) {
    const target = path.join(folder, name);
    await fs.rename(target, target + '.real');
    await fs.symlink(target + '.real', target);
    assert.equal((await download(id)).status, 400);
    await fs.rename(target + '.real', target);
  }
  await fs.rename(folder, folder + '.real');
  await fs.symlink(folder + '.real', folder);
  assert.equal((await download(id)).status, 400);
});

test('aborted streaming closes data and directory descriptors and frees the request slot', async (t) => {
  const { service, file, download, limiter } = await fixture(t);
  await service.backup(file, Buffer.alloc(180000));
  const [{ id }] = await service.backups(file);
  const handles = [];
  const open = fs.open;
  t.mock.method(fs, 'open', async (...args) => {
    const handle = await open(...args);
    handles.push(handle);
    return handle;
  });
  const failure = new Error('Client disconnected');
  const result = await download(id, { write: (_chunk, _encoding, done) => done(failure) });
  assert.equal(result.status, 200);
  assert.equal(result.error, failure);
  assert.ok(handles.length >= 3);
  assert.ok(handles.every((handle) => handle.fd === -1));
  assert.equal(limiter.active, 0);
});

test('streaming never reads appended bytes and reports truncation after headers were sent', async (t) => {
  const { service, file, folder, download, limiter } = await fixture(t);
  const bytes = Buffer.alloc(100000, 65);
  await service.backup(file, bytes);
  const [{ id }] = await service.backups(file);
  const data = path.join(folder, id + '.data');
  const grown = await download(id, { onHeaders: () => appendFileSync(data, 'extra') });
  assert.equal(grown.headers['Content-Length'], bytes.length);
  assert.deepEqual(grown.body, bytes);
  await fs.truncate(data, bytes.length);
  const shortened = await download(id, { onHeaders: () => truncateSync(data, 1) });
  assert.equal(shortened.error?.code, 'ESTALE');
  assert.equal(limiter.active, 0);
});
