'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { RestoreQueue } = require('./build/restore-queue');

test('restoration limits reads, promotes the selected tab and drops closed tabs', async () => {
  const queue = new RestoreQueue(2);
  const order = [];
  const errors = [];
  let release;
  const blocked = new Promise((resolve) => {
    release = resolve;
  });
  for (const id of ['a', 'b', 'c', 'd', 'e']) {
    queue.add(id, async () => {
      order.push(id);
      await blocked;
    });
  }
  const done = queue.run((error) => errors.push(error));
  assert.deepEqual(order, ['a', 'b']);
  queue.prioritize('e');
  queue.cancel('d');
  queue.prioritize('d');
  queue.prioritize('a');
  release();
  await done;
  assert.deepEqual(order, ['a', 'b', 'e', 'c']);
  assert.deepEqual(errors, []);
});

test('an unexpected read failure releases the slot and does not starve remaining tabs', async () => {
  assert.throws(() => new RestoreQueue(0), RangeError);
  const queue = new RestoreQueue(1);
  const error = new Error('read failed');
  const events = [];
  queue.add('broken', async () => {
    throw error;
  });
  queue.add('healthy', async () => {
    events.push('healthy');
  });
  await queue.run((e) => events.push(e));
  assert.deepEqual(events, [error, 'healthy']);
});
