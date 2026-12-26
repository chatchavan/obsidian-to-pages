import esbuild from 'esbuild';
import builtins from 'node:module';

const external = ['obsidian', 'electron', '@codemirror/*', '@lezer/*', ...builtins.builtinModules, ...builtins.builtinModules.map((m) => 'node:' + m)];

// The Obsidian plugin.
await esbuild.build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'es2022',
  external,
  outfile: 'main.js',
  logLevel: 'info',
});

// The standalone CLI.
await esbuild.build({
  entryPoints: ['src/cli/copy-bundle.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  outfile: 'dist/copy-bundle.mjs',
  logLevel: 'info',
});
