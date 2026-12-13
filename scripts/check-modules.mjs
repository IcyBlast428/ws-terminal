import { build } from 'esbuild';

// Inspect the runtime graph. Type-only imports disappear during compilation.
async function checkModules(entryPoints, platform) {
  const { metafile } = await build({
    entryPoints,
    platform,
    bundle: true,
    packages: 'external',
    external: ['/assets/*'],
    write: false,
    outdir: 'out',
    metafile: true
  });

  const checked = new Set();
  function visit(path, stack) {
    if (checked.has(path)) return;
    const first = stack.indexOf(path);
    if (first >= 0) {
      throw new Error('Circular imports: ' + [...stack.slice(first), path].join(' -> '));
    }
    for (const dependency of metafile.inputs[path].imports) {
      if (!dependency.external) visit(dependency.path, [...stack, path]);
    }
    checked.add(path);
  }
  for (const path of Object.keys(metafile.inputs)) visit(path, []);
  console.log(`Checked ${checked.size} ${platform} modules for import cycles`);
}

await checkModules(['frontend/app.ts', 'frontend/auth.ts'], 'browser');
await checkModules(['server/src/index.ts', 'server/src/directory-worker.ts'], 'node');
