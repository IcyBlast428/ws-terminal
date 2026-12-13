'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { physicalPath } = require('./filesystem-context');

const run = promisify(execFile);
const stale = () => Object.assign(new Error('File changed on disk'), { code: 'ESTALE' });

function fingerprint(stat) {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
}

// Resolve the logical path again: the open handle can outlive a rename or symlink change.
async function verifyTarget(filePath, expectedStat) {
  let current;
  try {
    current = await fs.stat(await physicalPath(filePath));
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) throw stale();
    throw error;
  }
  if (fingerprint(current) !== fingerprint(expectedStat)) throw stale();
}

// In-place writes preserve hard links and permissions. These checks detect conflicts
// across awaits but cannot exclude writers outside this process.
async function verifyContents(filePath, handle, size, version, snapshot) {
  const stat = snapshot || await handle.stat();
  if (stat.size !== size) throw stale();
  const hash = crypto.createHash('sha256');
  const buffer = Buffer.allocUnsafe(Math.min(65536, size));
  let offset = 0;
  while (offset < size) {
    const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, size - offset), offset);
    if (!bytesRead) throw stale();
    hash.update(buffer.subarray(0, bytesRead));
    offset += bytesRead;
  }
  if (hash.digest('hex') !== version) throw stale();
  await verifyTarget(filePath, stat);
  return stat;
}

// GNU mv uses a no-replace rename on Linux. A skipped move can still exit successfully.
async function moveExclusive(source, target) {
  const original = await fs.lstat(source);
  if (original.dev !== (await fs.stat(path.dirname(target))).dev) {
    throw Object.assign(new Error('Cross-filesystem moves are not supported; copy first'), { code: 'EXDEV' });
  }
  await run('/usr/bin/mv', ['--no-clobber', '--no-target-directory', '--', source, target], {
    timeout: 30000, maxBuffer: 8192, env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }
  });
  const remaining = await fs.lstat(source).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
  if (remaining) throw Object.assign(new Error('Destination already exists; nothing was overwritten'), { code: 'EEXIST' });
  const moved = await fs.lstat(target);
  if (moved.dev !== original.dev || moved.ino !== original.ino) throw stale();
}

module.exports = { fingerprint, verifyTarget, verifyContents, moveExclusive };
