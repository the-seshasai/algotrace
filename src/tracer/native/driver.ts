// Generates the C++ `main` that builds LeetCode's inputs, calls the solution and reports the
// result (or runs a design problem's op sequence). Pure.
import type { DesignCall } from '../../input/design';
import type { ArgSpec, TypeNode } from '../../input/parse';

export function cppType(t: TypeNode): string {
  switch (t.kind) {
    case 'prim':
      return { integer: 'int', long: 'long long', double: 'double', boolean: 'bool', string: 'string', character: 'char' }[t.name];
    case 'array':
      return `vector<${cppType(t.of)}>`;
    case 'ListNode':
      return 'ListNode*';
    case 'TreeNode':
      return 'TreeNode*';
  }
}

function charLiteral(s: string): string {
  const c = s === "'" ? "\\'" : s === '\\' ? '\\\\' : s === '\n' ? '\\n' : s;
  return `'${c}'`;
}

function num(v: unknown, t: 'integer' | 'long' | 'double'): string {
  const n = Number(v);
  if (t === 'double') return Number.isInteger(n) ? `${n}.0` : String(n);
  if (t === 'long') return `${String(v)}LL`;
  // INT_MIN can't be written as a plain literal in C++ (-2147483648 is unary minus on a long).
  return n === -2147483648 ? '(-2147483647 - 1)' : String(v);
}

export function cppLiteral(t: TypeNode, v: unknown, cyclePos?: number): string {
  switch (t.kind) {
    case 'prim':
      switch (t.name) {
        case 'integer':
        case 'long':
        case 'double':
          return num(v, t.name);
        case 'boolean':
          return v ? 'true' : 'false';
        case 'string':
          return `string(${JSON.stringify(v)})`;
        case 'character':
          return charLiteral(String(v));
      }
      return '0';
    case 'array':
      return `${cppType(t)}{${(v as unknown[]).map((x) => cppLiteral(t.of, x)).join(', ')}}`;
    case 'ListNode':
      return `::__at::make_list({${(v as number[]).join(', ')}}${cyclePos !== undefined ? `, ${cyclePos}` : ''})`;
    case 'TreeNode':
      return `::__at::make_tree({${(v as (number | null)[]).map((x) => (x === null ? 'std::nullopt' : String(x))).join(', ')}})`;
  }
}

const decls = (args: ArgSpec[], prefix: string) =>
  args.map((a, i) => `${cppType(a.type)} ${prefix}${i} = ${cppLiteral(a.type, JSON.parse(a.raw), a.cyclePos)};`).join(' ');
const names = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(', ');

/** Calls `expr` (a method call) and reports its value, or none for void methods. */
function callAndReport(expr: string, kind: string, index?: number): string {
  // Through a template: `if constexpr` only discards the void/non-void branch inside one.
  return `::__at::call_report("${kind}", ${index ?? -1}, [&]() -> decltype(auto) { return ${expr}; });`;
}

export function cppDriver(job: { methodName: string; args: ArgSpec[]; design?: DesignCall; recordBudget: number; countBudget: number }): string {
  const lines: string[] = ['int main() {', `  ::__at::begin(${job.recordBudget}, ${job.countBudget});`];
  if (job.design) {
    const d = job.design;
    lines.push(`  ${decls(d.ctor, '__c')}`);
    lines.push(`  ::__at::op_begin(${JSON.stringify(d.classname)}, 0${d.ctor.length ? ', ' + names(d.ctor.length, '__c') : ''});`);
    lines.push(`  auto* __obj = new ${d.classname}(${names(d.ctor.length, '__c')});`);
    lines.push('  ::__at::result_void("opres"); ::__at::op_end();');
    d.ops.forEach((op, i) => {
      const n = i + 1;
      const call = `__obj->${op.name}(${names(op.args.length, `__a${n}_`)})`;
      lines.push(`  { ${decls(op.args, `__a${n}_`)} ::__at::op_begin(${JSON.stringify(op.name)}, ${n}${op.args.length ? ', ' + names(op.args.length, `__a${n}_`) : ''}); ${callAndReport(call, 'opres', n)} ::__at::op_end(); }`);
    });
  } else {
    lines.push(`  ${decls(job.args, '__a')}`);
    lines.push('  Solution __sol;');
    lines.push(`  ${callAndReport(`__sol.${job.methodName}(${names(job.args.length, '__a')})`, 'result')}`);
  }
  lines.push('  ::__at::write_end("ok", "");', '  return 0;', '}');
  return lines.join('\n') + '\n';
}
