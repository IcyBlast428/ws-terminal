'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseClientMessage } = require('../server/build/terminal-protocol');

test('rejects null, arrays, and malformed JSON without throwing', () => {
  assert.equal(parseClientMessage(Buffer.from('null'), 1024), null);
  assert.equal(parseClientMessage(Buffer.from('[]'), 1024), null);
  assert.equal(parseClientMessage(Buffer.from('{'), 1024), null);
});

test('accepts protocol objects and flags oversized input', () => {
  assert.deepEqual(
    parseClientMessage(Buffer.from('{"type":"resize","cols":120,"rows":40}'), 1024),
    { type: 'resize', cols: 120, rows: 40 }
  );
  assert.deepEqual(parseClientMessage(Buffer.from('{"type":"close"}'), 1024), { type: 'close' });
  assert.deepEqual(parseClientMessage(Buffer.alloc(10), 5), { error: 'input too large' });
});

test('the PTY protocol only accepts input, resize, ack and close commands', () => {
  const parse = message => parseClientMessage(Buffer.from(JSON.stringify(message)), 1024);
  assert.deepEqual(parse({ type: 'input', data: '中文' }), { type: 'input', data: '中文' });
  assert.deepEqual(parse({ type: 'ack', sequence: 1 }), { type: 'ack', sequence: 1 });
  for (const frame of [
    { type: 'input', data: 123 }, { type: 'resize', cols: '100', rows: 24 }, { type: 'ack', sequence: 1.5 },
    { type: 'fs:list', path: '/example' }, { type: 'fs:read', path: '/example' },
    { type: 'fs:write', path: '/example', content: 'pending', expectedVersion: '0'.repeat(64) },
    { type: 'fs:mutate', operation: 'create-file', path: '/example', name: 'child' }
  ]) assert.equal(parse(frame), null, frame.type);
});

test('fragmented and ArrayBuffer frames honor the same byte limit as strings', () => {
  const text = JSON.stringify({ type: 'input', data: '中文' });
  const bytes = Buffer.from(text);
  const split = bytes.indexOf('中') + 1;
  for (const frame of [text, bytes, [bytes.subarray(0, split), bytes.subarray(split)], Uint8Array.from(bytes).buffer]) {
    assert.deepEqual(parseClientMessage(frame, bytes.length), { type: 'input', data: '中文' });
    assert.deepEqual(parseClientMessage(frame, bytes.length - 1), { error: 'input too large' });
  }
});
