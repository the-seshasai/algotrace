// Copies the Pyodide runtime from node_modules into public/pyodide so it ships
// inside the extension. MV3 forbids loading remote code, so never use a CDN.
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', 'pyodide');
const dest = join(root, 'public', 'pyodide');

if (!existsSync(src)) {
  console.warn('[copy-pyodide] node_modules/pyodide not found; skipping');
  process.exit(0);
}
mkdirSync(dest, { recursive: true });
const wanted = /\.(mjs|js|wasm|zip|json)$/;
const skip = new Set(['package.json']);
for (const f of readdirSync(src)) {
  if (wanted.test(f) && !skip.has(f) && !f.endsWith('.d.ts')) {
    cpSync(join(src, f), join(dest, f));
  }
}
console.log('[copy-pyodide] copied runtime to public/pyodide');
