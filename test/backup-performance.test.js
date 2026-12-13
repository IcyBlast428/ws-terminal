'use strict';
const test = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { FileService } = require('../server/build/file-service');
const { readTextFile } = require('../server/build/filesystem');

// Run explicitly after a build. Timings are diagnostic, never pass/fail thresholds.
test(
  'measure text saves as unrelated backup history grows',
  {
    skip: process.env.WS_TERMINAL_BENCH_BACKUPS !== '1'
  },
  async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ws-history-bench-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    for (const count of [0, 100, 1000, 5000]) {
      const backupDir = path.join(root, 'backups-' + count);
      const file = path.join(root, 'example');
      await fs.mkdir(backupDir);
      // Ten snapshots per path, in the 1.4.0 on-disk format.
      for (let offset = 0; offset < count; offset += 10) {
        const value = path.join(root, 'unrelated-' + offset);
        const dir = path.join(backupDir, crypto.createHash('sha256').update(value).digest('hex'));
        await fs.mkdir(dir);
        await Promise.all(
          Array.from({ length: 10 }, async (_, i) => {
            const date = new Date(1700000000000 + offset + i);
            const id = date.getTime() + '-' + crypto.randomUUID();
            await fs.writeFile(path.join(dir, id + '.data'), Buffer.alloc(1024));
            await fs.writeFile(
              path.join(dir, id + '.json'),
              JSON.stringify({ id, path: value, size: 1024, createdAt: date.toISOString() })
            );
          })
        );
      }
      const service = new FileService({
        backupDir,
        backupCount: 10,
        backupMaxBytes: 256 * 1024 * 1024,
        maxFileBytes: 4096
      });
      const start = performance.now();
      await service.reconcileBackups?.(); // The baseline release has no startup pass.
      const scan = performance.now() - start;
      await fs.writeFile(file, 'A'.repeat(1024));
      let state = await readTextFile(file, 4096);
      const samples = [];
      for (let i = 0; i < 30; i++) {
        const before = performance.now();
        state = await service.write(file, String(i % 10).repeat(1024), state.version);
        if (i >= 10) samples.push(performance.now() - before);
      }
      samples.sort((a, b) => a - b);
      t.diagnostic(
        `unrelated=${count} scan=${scan.toFixed(2)}ms median=${((samples[9] + samples[10]) / 2).toFixed(2)}ms p95=${samples[18].toFixed(2)}ms`
      );
    }
  }
);
