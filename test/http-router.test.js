'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { readConfig } = require('../server/build/config');
const { createHttpHandler } = require('../server/build/http-router');

// Exercise the real dispatcher without a listening socket or a running PTY.
function fixture(services) {
  const config = readConfig(['node', 'server'], { WS_TERMINAL_TOKEN: 'http-router-test-token-at-least-24' });
  const filesystemLimiter = { active: 0, maximum: 1 };
  const handler = createHttpHandler({
    config,
    filesystemLimiter,
    auth: { verifyRequest: (req) => req.authenticated },
    ...services
  });
  async function send(
    url,
    { method = 'GET', body = '', authenticated = true, origin = 'http://localhost' } = {}
  ) {
    const req = Object.assign(Readable.from([Buffer.from(body)]), {
      method,
      url,
      authenticated,
      headers: { host: 'localhost', origin },
      socket: { remoteAddress: '127.0.0.1' }
    });
    const res = {
      setHeader() {},
      writeHead(status) {
        this.status = status;
        this.headersSent = true;
      },
      end(data) {
        this.body = JSON.parse(data);
      }
    };
    await handler(req, res);
    return { status: res.status, body: res.body };
  }
  return { send, filesystemLimiter };
}

test('file and draft requests check the session and origin before dispatching', async () => {
  const { send, filesystemLimiter } = fixture({});
  for (const path of ['/api/filesystem/stat?path=%2F', '/api/drafts']) {
    assert.equal((await send(path, { authenticated: false })).status, 401);
    assert.equal((await send(path, { origin: 'https://other.invalid' })).status, 403);
    assert.equal(filesystemLimiter.active, 0);
  }
});

test('HTTP files and drafts share capacity, including while a request is pending', async () => {
  let finish;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  const { send, filesystemLimiter } = fixture({
    fileService: { metadata: () => pending },
    drafts: { list: async () => [] }
  });
  const read = send('/api/filesystem/stat?path=%2Fnote');
  assert.equal(filesystemLimiter.active, 1);
  assert.equal((await send('/api/drafts')).status, 429);
  finish({ path: '/note', size: 123 });
  assert.deepEqual(await read, { status: 200, body: { path: '/note', size: 123 } });
  assert.deepEqual(await send('/api/drafts'), { status: 200, body: { items: [] } });
  assert.equal(filesystemLimiter.active, 0);
});

test('HTTP saves reject malformed JSON, propagate conflicts and release the request slot', async () => {
  const writes = [];
  const { send, filesystemLimiter } = fixture({
    fileService: {
      async write(...args) {
        writes.push(args);
        throw Object.assign(new Error('File changed on disk'), { code: 'ESTALE' });
      }
    }
  });
  const write = (body) => send('/api/filesystem/write', { method: 'POST', body });
  for (const invalid of ['{', 'null', '[]']) assert.equal((await write(invalid)).status, 400);
  const doc = { path: '/note', content: '中文', expectedVersion: 'a'.repeat(64) };
  assert.equal((await write(JSON.stringify(doc))).status, 409);
  assert.deepEqual(writes, [[doc.path, doc.content, doc.expectedVersion]]);
  assert.equal(filesystemLimiter.active, 0);
});
