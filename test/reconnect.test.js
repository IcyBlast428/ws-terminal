'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const { readConfig } = require('../server/build/config');
const { TerminalManager } = require('../server/build/terminal-manager');

class Socket extends EventEmitter {
  constructor() { super(); this.readyState = 1; this.bufferedAmount = 0; this.messages = []; }
  send(data) { this.messages.push(JSON.parse(data)); }
  close(code, reason) { this.readyState = 3; this.reason = reason; this.emit('close'); }
  terminate() { this.close(1006, ''); }
  input(message) { this.emit('message', Buffer.from(JSON.stringify(message))); }
  sequences() { return this.messages.filter(message => message.type === 'output').map(message => message.sequence); }
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) {
  for (let attempt = 0; attempt < 100; attempt++) { if (check()) return; await wait(20); }
  throw new Error('Condition did not become true');
}

test('retains the same PTY across disconnect, replays output, isolates logins, and closes explicitly', { skip: process.platform !== 'linux' }, async () => {
  const config = readConfig(['node', 'server'], { WS_TERMINAL_TOKEN: 'reconnect-test-token-at-least-24', WS_TERMINAL_SHELL: '/bin/bash', WS_TERMINAL_CWD: '/tmp' });
  const manager = new TerminalManager(config, { log() {}, error() {} });
  const first = new Socket(); const url = new URL('http://localhost/ws/terminal');
  const session = manager.createSession(first, url, {}, '127.0.0.1', 'login-one');
  try {
    assert.equal(manager.ownedSession(session.id, 'login-two'), null);
    first.emit('message', Buffer.from(JSON.stringify({ type: 'input', data: 'printf "BEFORE_%s\\n" "DETACH"\n' })));
    await until(() => first.messages.some(message => message.type === 'output' && message.data.includes('BEFORE_DETACH')));
    const last = Math.max(...first.messages.filter(message => message.type === 'output').map(message => message.sequence));
    first.close(1006, 'network interrupted');
    assert.equal(manager.size(), 1); assert.equal(session.attached, false);
    session.term.write('printf "AFTER_%s\\n" "DETACH"\n'); await wait(100);
    const resumed = new Socket(); assert.equal(session.attach(resumed, last, true), true);
    assert.equal(resumed.messages[0].id, session.id); assert.equal(resumed.messages[0].resumed, true);
    assert.ok(resumed.messages.some(message => message.type === 'output' && message.data.includes('AFTER_DETACH')));
    assert.ok(resumed.messages.filter(message => message.type === 'output').every(message => message.sequence > last));
    resumed.emit('message', Buffer.from('{"type":"close"}')); assert.equal(manager.size(), 0);
    await until(() => { try { process.kill(session.term.pid, 0); return false; } catch { return true; } });
  } finally { manager.shutdown(); }
});

test('expires detached terminals and revokes disconnected sessions on logout', { skip: process.platform !== 'linux' }, async () => {
  const config = readConfig(['node', 'server'], { WS_TERMINAL_TOKEN: 'reconnect-test-token-at-least-24', WS_TERMINAL_CWD: '/tmp' });
  config.reconnectGraceMs = 40;
  const manager = new TerminalManager(config, { log() {}, error() {} });
  try {
    const socket = new Socket(); manager.createSession(socket, new URL('http://localhost/ws/terminal'), {}, 'local', 'owner');
    socket.close(); await until(() => manager.size() === 0);
    const second = new Socket(); manager.createSession(second, new URL('http://localhost/ws/terminal'), {}, 'local', 'owner');
    second.close(); assert.equal(manager.closeByAuthSession('owner'), 1); assert.equal(manager.size(), 0);
  } finally { manager.shutdown(); }
});

// Drive PTY callbacks synchronously so frame sizes and ACK timing are deterministic.
function simulatedSession(t) {
  const config = readConfig(['node', 'server'], {
    WS_TERMINAL_TOKEN: 'reconnect-test-token-at-least-24', WS_TERMINAL_CWD: '/tmp',
    WS_TERMINAL_WS_HIGH_WATER_BYTES: '65536', WS_TERMINAL_WS_LOW_WATER_BYTES: '16384'
  });
  const term = {
    input: [], paused: false,
    onData(listener) { this.output = listener; }, onExit() {}, kill() {},
    write(text) { this.input.push(text); },
    pause() { this.paused = true; }, resume() { this.paused = false; }
  };
  t.mock.method(require('node-pty'), 'spawn', () => term);
  const manager = new TerminalManager(config, { log() {}, error() {} });
  t.after(() => manager.shutdown());
  const first = new Socket();
  const session = manager.createSession(first, new URL('http://localhost/ws/terminal'), {}, 'local', 'owner');
  return { first, session, manager, term, config };
}

test('takeover rotates attachment version and ignores late input and close from the old page', { skip: process.platform !== 'linux' }, t => {
  const { first, session, manager, term } = simulatedSession(t);
  const second = new Socket();
  assert.equal(first.messages[0].attachmentVersion, 1);
  session.attach(second, 0, true);
  assert.equal(first.reason, 'session attached elsewhere');
  assert.equal(second.messages[0].attachmentVersion, 2);
  assert.equal(manager.listSessions('owner')[0].attachmentVersion, 2);
  first.input({ type: 'input', data: 'old' });
  first.input({ type: 'close' });
  assert.equal(manager.size(), 1);
  second.input({ type: 'input', data: 'new' });
  assert.deepEqual(term.input, ['new']);
  second.input({ type: 'close' });
  assert.equal(manager.size(), 0);
});

test('rejects oversize bracketed paste without closing or partially writing to the PTY', { skip: process.platform !== 'linux' }, t => {
  const { first, term, manager, config } = simulatedSession(t);
  const text = '文'.repeat(Math.floor(config.maxInputBytes / 3)) + 'x';
  assert.equal(Buffer.byteLength(text), config.maxInputBytes);
  first.input({ type: 'input', data: '\x1b[200~' + text + '\x1b[201~' });
  assert.equal(manager.size(), 1);
  assert.equal(first.messages.at(-1).type, 'system');
  assert.deepEqual(term.input, []);
  first.input({ type: 'input', data: text });
  assert.deepEqual(term.input, [text]);
});

test('replay and live output share a bounded, ordered ACK window', { skip: process.platform !== 'linux' }, t => {
  const { first, term, session, config } = simulatedSession(t);
  first.close(1006, 'offline');
  const frame = 'x'.repeat(config.wsHighWaterBytes / 4);
  for (let i = 0; i < 9; i++) term.output(frame);
  const second = new Socket();
  session.attach(second, 0, true);
  assert.deepEqual(second.sequences(), [1, 2, 3, 4]);
  assert.equal(term.paused, true);
  term.output('live'); // Data already in flight when the PTY paused.
  second.input({ type: 'ack', sequence: 2 });
  assert.deepEqual(second.sequences(), [1, 2, 3, 4]);
  second.input({ type: 'ack', sequence: 3 });
  assert.deepEqual(second.sequences(), [1, 2, 3, 4, 5, 6, 7]);
  second.input({ type: 'ack', sequence: 7 });
  assert.deepEqual(second.sequences(), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(second.messages.at(-1).data, 'live');
  assert.equal(term.paused, false);
});

test('socket drain flushes queued replay, detaching resets the cursor without dropping newer output', { skip: process.platform !== 'linux' }, async t => {
  const { first, term, session, config } = simulatedSession(t);
  first.close();
  for (let i = 0; i < 3; i++) term.output('x'.repeat(config.wsHighWaterBytes));
  const second = new Socket();
  second.bufferedAmount = config.wsHighWaterBytes;
  session.attach(second, 0, true);
  assert.deepEqual(second.sequences(), []);
  second.bufferedAmount = 0;
  await until(() => second.sequences().length === 1);
  second.close();
  assert.equal(term.paused, false);
  term.output('tail');
  const third = new Socket();
  session.attach(third, 2, true);
  assert.deepEqual(third.sequences(), [3]);
  second.input({ type: 'ack', sequence: 3 });
  assert.deepEqual(third.sequences(), [3]);
  third.input({ type: 'ack', sequence: 3 });
  assert.deepEqual(third.sequences(), [3, 4]);
  assert.equal(term.paused, false);
});

test('legacy filesystem frames cannot invoke file operations or send input to a PTY', { skip: process.platform !== 'linux' }, async t => {
  const { first, term } = simulatedSession(t);
  const initialMessages = first.messages.length;
  const files = require('../server/build/filesystem');
  const methods = ['listDirectory', 'readTextFile', 'writeTextFile', 'createEntry', 'renameEntry', 'deleteEntry'];
  const calls = methods.map(name => t.mock.method(files, name, async () => ({})));
  for (const type of ['fs:list', 'fs:read', 'fs:write', 'fs:mutate']) {
    first.input({ type, requestId: type, path: '/example', name: 'child', operation: 'create-file',
      content: 'ignored', expectedVersion: 'a'.repeat(64) });
  }
  await new Promise(resolve => setImmediate(resolve));
  for (const call of calls) assert.equal(call.mock.callCount(), 0);
  assert.equal(first.messages.length, initialMessages);
  assert.deepEqual(term.input, []);
  first.input({ type: 'input', data: 'still connected' });
  assert.deepEqual(term.input, ['still connected']);
});
