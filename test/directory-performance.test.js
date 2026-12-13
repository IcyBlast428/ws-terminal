'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { monitorEventLoopDelay } = require('node:perf_hooks');
const { setTimeout: delay } = require('node:timers/promises');
const { listDirectory } = require('../server/build/filesystem');

// Schedule keystrokes outside the event loop under test. This measures the path
// through the Node main thread and PTY, excluding the network and browser.
async function startProbe(t) {
  const pty = require('node-pty');
  const { Worker } = require('node:worker_threads');
  const { once } = require('node:events');
  const child = pty.spawn('/bin/sh', ['-c', 'stty raw -echo && printf R && exec cat']);
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('No PTY ready signal')), 5000);
    const ready = child.onData((data) => {
      if (!data.includes('R')) return;
      ready.dispose();
      clearTimeout(timeout);
      resolve();
    });
  });
  const pending = [],
    samples = [];
  child.onData((data) => {
    const now = process.hrtime.bigint();
    for (const key of data) {
      assert.equal(key, 'x');
      samples.push(Number(now - pending.shift()) / 1e6);
    }
  });
  const producer = new Worker(
    `
    const { parentPort } = require('node:worker_threads');
    const timer = setInterval(() => parentPort.postMessage(process.hrtime.bigint()), 5);
    parentPort.once('message', () => { clearInterval(timer); parentPort.close(); });
  `,
    { eval: true }
  );
  t.after(() => producer.terminate());
  producer.on('message', (time) => {
    pending.push(time);
    child.write('x');
  });
  await once(producer, 'message');
  return async () => {
    producer.postMessage('stop');
    await once(producer, 'exit');
    const deadline = performance.now() + 5000;
    while (pending.length && performance.now() < deadline) await delay(2);
    assert.equal(pending.length, 0, 'all keystrokes must echo');
    return samples;
  };
}

// Run in each built release with WS_TERMINAL_BENCH_DIRECTORY=1, on the same filesystem.
// Measure the full list call including per-page file sizes. Timings are diagnostic only.
test(
  'measure directory pagination and main thread delay with 100,000 files',
  {
    skip: process.env.WS_TERMINAL_BENCH_DIRECTORY !== '1'
  },
  async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-directory-bench-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    for (let i = 0; i < 100_000; i++) {
      const name = 'file-' + String((i * 17) % 100_000).padStart(5, '0') + '.txt';
      fs.closeSync(fs.openSync(path.join(root, name), 'wx'));
    }

    const stopProbe = await startProbe(t);
    const lag = monitorEventLoopDelay({ resolution: 1 });
    lag.enable();
    await delay(10);
    lag.reset();

    const initialRSS = process.memoryUsage.rss() / 1024 / 1024;
    const samples = [];
    let revision;
    for (let index = 0; index <= 10; index++) {
      const offset = index * 500;
      const start = performance.now();
      const result = await listDirectory(root, 500, false, { offset, revision });
      samples.push(performance.now() - start);
      revision ??= result.revision;
      assert.equal(result.revision, revision);
      assert.equal(result.total, 100_000);
      assert.equal(result.entries.length, 500);
      assert.equal(result.entries[0].name, 'file-' + String(offset).padStart(5, '0') + '.txt');
      assert.equal(result.entries[0].size, 0);
    }
    const ptySamples = await stopProbe();
    lag.disable();
    const peakRSS = process.resourceUsage().maxRSS / 1024;
    assert.ok(ptySamples.length > 0);
    ptySamples.sort((a, b) => a - b);
    const first = samples.shift();
    samples.sort((a, b) => a - b);
    const median = (samples[4] + samples[5]) / 2;
    t.diagnostic(
      `first=${first.toFixed(2)}ms nextMedian=${median.toFixed(2)}ms maxEventLoopDelay=${(lag.max / 1e6).toFixed(2)}ms`
    );
    const ptyP95 = ptySamples[Math.ceil(ptySamples.length * 0.95) - 1];
    t.diagnostic(
      `ptyEchoP95=${ptyP95.toFixed(2)}ms ptyEchoMax=${ptySamples.at(-1).toFixed(2)}ms samples=${ptySamples.length}`
    );
    t.diagnostic(`initialRSS=${initialRSS.toFixed(1)}MiB peakRSS=${peakRSS.toFixed(1)}MiB`);
  }
);
