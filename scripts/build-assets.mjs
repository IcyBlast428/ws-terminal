import { build } from 'esbuild';
import { readFile, readdir, writeFile, cp, mkdir, unlink } from 'node:fs/promises';
const { metafile } = await build({
  entryPoints: ['frontend/app.ts', 'frontend/auth.ts'],
  bundle: true,
  minify: true,
  format: 'esm',
  splitting: true,
  target: ['es2022'],
  outdir: 'public/assets',
  entryNames: '[name].bundle',
  chunkNames: 'chunks/[name]-[hash]',
  metafile: true,
  external: ['/assets/*']
});
const inputs = Object.keys(metafile.inputs);
const files = Object.keys(metafile.outputs);
await writeFile('server/build/assets.json', JSON.stringify(files, null, 2) + '\n');

// A static import from a toolbar or a shared helper can silently undo lazy loading.
const initial = new Set();
function collect(path) {
  if (initial.has(path)) return;
  initial.add(path);
  for (const entry of metafile.outputs[path].imports) {
    if (!entry.external && entry.kind !== 'dynamic-import') collect(entry.path);
  }
}
collect('public/assets/app.bundle.js');
let bytes = 0;
for (const path of initial) {
  const output = metafile.outputs[path];
  bytes += output.bytes;
  for (const input of Object.keys(output.inputs)) {
    if (
      /^node_modules\/(@codemirror|codemirror|@lezer|diff|papaparse|marked|dompurify|pdfjs-dist)\//.test(input)
    ) {
      throw new Error('Unexpected eager dependency ' + input);
    }
  }
}
console.log(`Workbench initial JS: ${bytes} bytes in ${initial.size} modules`);
// Exercise the same pure frontend modules with Node's built-in test runner.
await build({
  entryPoints: [
    'frontend/preferences.ts',
    'frontend/workbench-model.ts',
    'frontend/filesystem-api.ts',
    'frontend/http.ts',
    'frontend/paths.ts',
    'frontend/restore-queue.ts',
    'frontend/terminal-matches.ts',
    'frontend/editor.ts'
  ],
  outdir: 'test/build',
  platform: 'node',
  format: 'cjs',
  target: ['node20']
});
const pdf = 'node_modules/pdfjs-dist';
await mkdir('public/assets/pdf', { recursive: true });
// Ship PDF.js's matching compatibility builds for offline browsers without Map.getOrInsertComputed.
for (const file of ['pdf.mjs', 'pdf.worker.mjs']) {
  const source = await readFile(`${pdf}/legacy/build/${file}`, 'utf8');
  await writeFile(`public/assets/pdf/${file}`, source.replaceAll('/******/ \n', '/******/\n'));
}
for (const directory of ['cmaps', 'standard_fonts', 'wasm', 'iccs'])
  await cp(`${pdf}/${directory}`, `public/assets/pdf/${directory}`, { recursive: true });
await cp(`${pdf}/LICENSE`, 'public/assets/pdf/LICENSE');
const packages = new Set(
  inputs
    .filter((input) => input.startsWith('node_modules/'))
    .map((input) => {
      const parts = input.slice('node_modules/'.length).split('/');
      return parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
    })
);
packages.add('pdfjs-dist');
const notices = [];
for (const name of [...packages].sort()) {
  const root = `node_modules/${name}`;
  const metadata = JSON.parse(await readFile(`${root}/package.json`, 'utf8'));
  const license = (await readdir(root)).find((file) => /^licen[sc]e(?:\.md|\.txt)?$/i.test(file));
  if (!license) throw new Error(`License file missing for bundled package ${name}`);
  notices.push(
    `${name} ${metadata.version}\n${'-'.repeat(60)}\n${await readFile(`${root}/${license}`, 'utf8')}`
  );
}
// The PDF.js legacy build embeds core-js, which is not in esbuild's input graph.
const coreLicense = await readFile('scripts/licenses/core-js-3.50.0.txt', 'utf8');
notices.push(`core-js 3.50.0 (bundled with PDF.js)\n${'-'.repeat(60)}\n${coreLicense}`);
await writeFile('public/assets/THIRD-PARTY-NOTICES.txt', notices.join('\n\n'));

// The offline bundle includes the whole public directory. Only prune old
// esbuild chunks after the new assets and their licenses are ready.
const chunks = 'public/assets/chunks';
for (const entry of await readdir(chunks, { withFileTypes: true })) {
  if (!entry.isFile() || !/^[\w.-]+-[A-Z0-9]{8}\.js$/.test(entry.name)) continue;
  const file = `${chunks}/${entry.name}`;
  if (!files.includes(file)) await unlink(file);
}
