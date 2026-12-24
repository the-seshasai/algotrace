// Ships the C/C++ toolchain inside the extension (MV3 forbids remote code, never a CDN):
//   public/clang/        Clang/LLD compiled to WebAssembly (@yowasp/clang) + its sysroot
//   public/clang/pre.h.pch   precompiled header: the standard headers + algotrace.hpp, so a
//                        solution compiles in ~1 s instead of ~4 s. Rebuilt only when the
//                        compiler, flags or headers change (stamp file).
//   public/tree-sitter/  the C++ parser used by the instrumenter
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = join(root, 'node_modules');
const clangSrc = join(nm, '@yowasp', 'clang', 'gen');
if (!existsSync(clangSrc)) {
  console.warn('[clang-assets] @yowasp/clang not installed; skipping');
  process.exit(0);
}
const clangOut = join(root, 'public', 'clang');
const tsOut = join(root, 'public', 'tree-sitter');
mkdirSync(clangOut, { recursive: true });
mkdirSync(tsOut, { recursive: true });
cpSync(clangSrc, clangOut, { recursive: true });
cpSync(join(nm, 'web-tree-sitter', 'tree-sitter.wasm'), join(tsOut, 'tree-sitter.wasm'));
cpSync(join(nm, 'tree-sitter-cpp', 'tree-sitter-cpp.wasm'), join(tsOut, 'tree-sitter-cpp.wasm'));
cpSync(join(nm, 'tree-sitter-c', 'tree-sitter-c.wasm'), join(tsOut, 'tree-sitter-c.wasm'));

const native = join(root, 'src', 'tracer', 'native');
const config = JSON.parse(readFileSync(join(native, 'config.json'), 'utf8'));
const runtime = readFileSync(join(native, 'algotrace.hpp'), 'utf8');
const runtimeImpl = readFileSync(join(native, 'algotrace_rt.cpp'), 'utf8');
const kinds = readFileSync(join(native, 'algotrace_kinds.h'), 'utf8');
const { preH, bitsAll } = await import(join(native, 'headers.mjs'));
const clangVersion = JSON.parse(readFileSync(join(nm, '@yowasp', 'clang', 'package.json'), 'utf8')).version;
const stamp = createHash('sha256').update(JSON.stringify([clangVersion, config.flags, preH(), bitsAll(config.headers), runtime, runtimeImpl, kinds])).digest('hex');
const stampFile = join(clangOut, 'pre.h.pch.stamp');
if (existsSync(stampFile) && readFileSync(stampFile, 'utf8') === stamp && existsSync(join(clangOut, 'pre.h.pch')) && existsSync(join(clangOut, 'algotrace_rt.o'))) {
  console.log('[clang-assets] toolchain copied; precompiled header up to date');
  process.exit(0);
}
console.log('[clang-assets] building the precompiled header (about 15-30 s, once)...');
const { runClang } = await import('@yowasp/clang');
const t0 = Date.now();
const out = await runClang(['clang++', '-x', 'c++-header', 'pre.h', ...config.flags, '-o', 'pre.h.pch'], {
  'pre.h': preH(), 'bits_all.h': bitsAll(config.headers), 'algotrace.hpp': runtime, 'algotrace_kinds.h': kinds,
});
writeFileSync(join(clangOut, 'pre.h.pch'), out['pre.h.pch']);
// The runtime's non-template code, compiled once and linked into every solution.
const rt = await runClang(['clang++', '-c', 'algotrace_rt.cpp', ...config.flags, '-o', 'algotrace_rt.o'], {
  'algotrace_rt.cpp': runtimeImpl, 'algotrace.hpp': runtime, 'algotrace_kinds.h': kinds,
});
writeFileSync(join(clangOut, 'algotrace_rt.o'), rt['algotrace_rt.o']);
writeFileSync(stampFile, stamp);
console.log(`[clang-assets] precompiled header built in ${Math.round((Date.now() - t0) / 1000)} s (${(out['pre.h.pch'].length / 1048576).toFixed(1)} MB)`);
