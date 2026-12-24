// Generates the C++ `main` for a C solution. Your C functions are declared extern "C", so
// inputs, results and the serializer are shared with the C++ tracer. LeetCode's C
// signatures add parameters metaData doesn't list; they are filled from the function's own
// parameter list:
//   T[]    -> (p, pSize)              T[][] -> (p, pSize, pColSize)
//   result T[] -> int* returnSize     T[][] -> int* returnSize, int** returnColumnSizes
// Design problems use LeetCode's C naming: LRUCache -> lRUCacheCreate, lRUCacheGet, ...
import type { DesignCall } from '../../input/design';
import type { ArgSpec, TypeNode } from '../../input/parse';
import { cppLiteral } from './driver';
import type { CFunctionSig, CType } from './instrumentC';

export class CDriverError extends Error {}

const elemType = (t: TypeNode): string => {
  if (t.kind !== 'prim') return 'int';
  return { integer: 'int', long: 'long long', double: 'double', boolean: 'bool', string: 'char*', character: 'char' }[t.name];
};
const lit = (t: TypeNode, v: unknown) => (t.kind === 'prim' && t.name === 'string' ? JSON.stringify(v) : cppLiteral(t, v));

interface Built {
  decls: string[];
  args: string[];
  display: string[]; // C++ values passed to op_begin for the timeline labels
}

/** Arguments for one C function call (skipping its first `obj` parameter for design methods). */
function buildCall(sig: CFunctionSig, specs: ArgSpec[], tag: string, skipFirst: boolean): Built {
  const out: Built = { decls: [], args: [], display: [] };
  let mi = 0;
  let last: { size: string; cols?: string; sizeUsed: boolean; colsUsed: boolean } | null = null;
  const params = skipFirst ? sig.params.slice(1) : sig.params;
  if (skipFirst) out.args.push('__obj');
  params.forEach((p, i) => {
    const v = `${tag}${i}`;
    const lname = p.name.toLowerCase();
    if (p.name === 'returnSize') return void out.args.push('&__rs');
    if (p.name === 'returnColumnSizes') return void out.args.push('&__rc');
    if (last && !last.colsUsed && last.cols && /col(umn)?sizes?$/.test(lname)) {
      last.colsUsed = true;
      return void out.args.push(last.cols);
    }
    if (last && !last.sizeUsed && /(size|len|length|count|sz)$/.test(lname) && p.type.ptr === 0) {
      last.sizeUsed = true;
      return void out.args.push(last.size);
    }
    const spec = specs[mi++];
    if (!spec) throw new CDriverError(`AlgoTrace can't tell what to pass for parameter \`${p.name}\` of \`${sig.name}\`.`);
    const t = spec.type;
    const val = JSON.parse(spec.raw) as unknown;
    if (t.kind === 'prim') {
      if (t.name === 'string') {
        out.decls.push(`std::string ${v} = ${JSON.stringify(val)};`);
        out.args.push(`${v}.data()`);
      } else {
        out.decls.push(`${elemType(t)} ${v} = ${lit(t, val)};`);
        out.args.push(v);
      }
      out.display.push(v);
      last = null;
    } else if (t.kind === 'ListNode' || t.kind === 'TreeNode') {
      out.decls.push(`auto ${v} = ${cppLiteral(t, val, spec.cyclePos)};`);
      out.args.push(v);
      out.display.push(v);
      last = null;
    } else if (t.kind === 'array' && t.of.kind === 'array') {
      const inner = t.of.of;
      const et = elemType(inner);
      const rows = (val as unknown[][]).map((r) => `{${r.map((x) => lit(inner, x)).join(', ')}}`).join(', ');
      out.decls.push(`std::vector<std::vector<${et}>> ${v} = {${rows}}; std::vector<${et}*> ${v}p; std::vector<int> ${v}c; for (auto& __r : ${v}) { ${v}p.push_back(__r.data()); ${v}c.push_back((int)__r.size()); }`);
      out.args.push(`${v}p.data()`);
      out.display.push(v);
      last = { size: `(int)${v}.size()`, cols: `${v}c.data()`, sizeUsed: false, colsUsed: false };
    } else if (t.kind === 'array') {
      const of = t.of;
      if (of.kind === 'prim' && of.name === 'string') {
        out.decls.push(`std::vector<std::string> ${v} = {${(val as string[]).map((s) => JSON.stringify(s)).join(', ')}}; std::vector<char*> ${v}p; for (auto& __s : ${v}) ${v}p.push_back(__s.data());`);
        out.args.push(`${v}p.data()`);
      } else if (of.kind === 'ListNode' || of.kind === 'TreeNode') {
        out.decls.push(`std::vector<${of.kind}*> ${v} = {${(val as unknown[]).map((x) => cppLiteral(of, x)).join(', ')}};`);
        out.args.push(`${v}.data()`);
      } else if (of.kind === 'prim' && of.name === 'boolean') {
        out.decls.push(`std::vector<unsigned char> ${v} = {${(val as boolean[]).map((x) => (x ? 1 : 0)).join(', ')}};`);
        out.args.push(`reinterpret_cast<bool*>(${v}.data())`);
      } else {
        out.decls.push(`std::vector<${elemType(of)}> ${v} = {${(val as unknown[]).map((x) => lit(of, x)).join(', ')}};`);
        out.args.push(`${v}.data()`);
      }
      out.display.push(v);
      last = { size: `(int)${v}.size()`, sizeUsed: false, colsUsed: false };
    }
  });
  if (mi < specs.length) throw new CDriverError(`\`${sig.name}\` has fewer parameters than the problem's input (${specs.length}).`);
  return out;
}

/** C++ expression for the call's result, converted using returnSize / returnColumnSizes. */
function resultExpr(sig: CFunctionSig, call: string): string | null {
  const t: CType = sig.ret;
  if (t.base === 'void' && t.ptr === 0) return null;
  const hasRS = sig.params.some((p) => p.name === 'returnSize');
  const hasRC = sig.params.some((p) => p.name === 'returnColumnSizes');
  const base = t.base.replace(/^const\s+/, '');
  if (t.ptr === 0) return call;
  if (t.ptr === 1 && /^struct (ListNode|TreeNode)$/.test(base)) return call;
  if (t.ptr === 1 && base === 'char') return `[&]() -> std::optional<std::string> { char* __s = ${call}; if (!__s) return std::nullopt; return std::string(__s); }()`;
  if (t.ptr === 1 && hasRS) return `[&]() { auto* __p = ${call}; return std::vector<std::remove_cv_t<std::remove_pointer_t<decltype(__p)>>>(__p, __p + (__p ? __rs : 0)); }()`;
  if (t.ptr === 2 && base === 'char' && hasRS) return `[&]() { char** __p = ${call}; std::vector<std::string> __v; for (int __i = 0; __p && __i < __rs; __i++) __v.push_back(__p[__i] ? __p[__i] : ""); return __v; }()`;
  if (t.ptr === 2 && hasRS && hasRC) return `[&]() { auto** __p = ${call}; using E = std::remove_cv_t<std::remove_pointer_t<std::remove_pointer_t<decltype(__p)>>>; std::vector<std::vector<E>> __v; for (int __i = 0; __p && __i < __rs; __i++) __v.emplace_back(__p[__i], __p[__i] + (__rc ? __rc[__i] : 0)); return __v; }()`;
  return `(const void*)(${call})`;
}

export function cDriver(
  job: { methodName: string; args: ArgSpec[]; design?: DesignCall; recordBudget: number; countBudget: number },
  functions: Map<string, CFunctionSig>,
  typedefs: string[],
): string {
  const need = (name: string): CFunctionSig => {
    const f = functions.get(name);
    if (!f) throw new CDriverError(`No function \`${name}\` found in your code.`);
    return f;
  };
  const lines: string[] = [];
  for (const t of typedefs) lines.push(`typedef struct __at_opaque_${t} ${t};`);
  const used: CFunctionSig[] = [];
  const body: string[] = ['int main() {', `  ::__at::begin(${job.recordBudget}, ${job.countBudget});`];
  const report = (sig: CFunctionSig, call: string, kind: string, index: number) => {
    const r = resultExpr(sig, call);
    return r === null ? `${call}; ::__at::result_void("${kind}");` : `{ auto __res = ${r}; ::__at::result("${kind}", __res, ${index}); }`;
  };
  if (job.design) {
    const d = job.design;
    const prefix = d.classname.charAt(0).toLowerCase() + d.classname.slice(1);
    const create = need(`${prefix}Create`);
    used.push(create);
    const c = buildCall(create, d.ctor, '__c', false);
    body.push(`  int __rs = 0; int* __rc = nullptr;`);
    body.push(`  ${c.decls.join(' ')}`);
    body.push(`  ::__at::op_begin(${JSON.stringify(d.classname)}, 0${c.display.length ? ', ' + c.display.join(', ') : ''});`);
    body.push(`  auto* __obj = ::${create.name}(${c.args.join(', ')});`);
    body.push('  ::__at::result_void("opres"); ::__at::op_end();');
    d.ops.forEach((op, i) => {
      const n = i + 1;
      const sig = need(`${prefix}${op.name.charAt(0).toUpperCase()}${op.name.slice(1)}`);
      if (!used.includes(sig)) used.push(sig);
      const b = buildCall(sig, op.args, `__a${n}_`, true);
      body.push(`  { __rs = 0; __rc = nullptr; ${b.decls.join(' ')} ::__at::op_begin(${JSON.stringify(op.name)}, ${n}${b.display.length ? ', ' + b.display.join(', ') : ''}); ${report(sig, `::${sig.name}(${b.args.join(', ')})`, 'opres', n)} ::__at::op_end(); }`);
    });
  } else {
    const sig = need(job.methodName);
    used.push(sig);
    const b = buildCall(sig, job.args, '__a', false);
    body.push(`  int __rs = 0; int* __rc = nullptr;`);
    body.push(`  ${b.decls.join(' ')}`);
    body.push(`  ${report(sig, `::${sig.name}(${b.args.join(', ')})`, 'result', -1)}`);
  }
  body.push('  ::__at::write_end("ok", "");', '  return 0;', '}');
  lines.push('extern "C" {', ...used.map((f) => `${f.signature};`), '}');
  return [...lines, ...body].join('\n') + '\n';
}
