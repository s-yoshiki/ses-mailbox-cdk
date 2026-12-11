// Bundles the search Lambdas into dist/. DuckDB is a native module, so it is installed for
// linux/arm64 next to the bundle instead of being bundled.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const dist = join(root, 'dist');
const externals = ['@duckdb/node-api', '@duckdb/node-bindings'];

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

await build({
  entryPoints: [join(root, 'src', 'lambda.ts')],
  outfile: join(dist, 'lambda.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  external: externals,
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
});

const catalog = readFileSync(join(root, '..', '..', 'pnpm-workspace.yaml'), 'utf8');
const version = /'@duckdb\/node-api':\s*['"]?([^'"\s]+)/.exec(catalog)?.[1];
if (!version) throw new Error('@duckdb/node-api is not in the pnpm catalog');
writeFileSync(
  join(dist, 'package.json'),
  JSON.stringify({ private: true, type: 'module', dependencies: { '@duckdb/node-api': version } }),
);
execFileSync(
  'npm',
  [
    'install',
    '--omit=dev',
    '--os=linux',
    '--cpu=arm64',
    '--no-audit',
    '--no-fund',
    '--ignore-scripts',
  ],
  { cwd: dist, stdio: 'inherit' },
);
console.log('search lambda built in', dist);
