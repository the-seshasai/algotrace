// C source -> instrumented C for the in-browser Clang tracer (web-tree-sitter, C grammar).
// Like instrument.ts for C++, hooks never add lines. C has no lambdas or templates, so each
// hook registers variables as (name, kind, ADDRESS) and the runtime reads them live
// (algotrace_c.h). Kinds come from `_Generic` for scalars and from the declared type for
// arrays, pointer+size pairs (LeetCode's `nums`/`numsSize`) and user structs.
import type { Node, Parser } from 'web-tree-sitter';
import { CppInstrumentError } from './instrument';

/** A declared type: base text plus pointer and array layers. */
export interface CType {
  base: string; // "int", "struct ListNode", "LRUCache", "unsigned int"
  ptr: number;
  dims: number;
}
interface Var {
  name: string;
  declEnd: number;
  type: CType;
}
interface Scope {
  parent: Scope | null;
  vars: Map<string, Var>;
}
interface Struct {
  key: string; // how declarations name it: "struct Pt" or "LRUCache"
  ctype: string; // C type to cast to: "struct Pt" or "LRUCache"
  display: string; // "Pt"
  fn: string; // __at_x_Pt
  fields: { name: string; type: CType }[];
}
export interface CFunctionSig {
  name: string;
  /** Verbatim signature, e.g. "int* twoSum(int* nums, int numsSize, int target, int* returnSize)". */
  signature: string;
  ret: CType;
  params: { name: string; type: CType }[];
}
export interface CInstrumentResult {
  code: string;
  functions: Map<string, CFunctionSig>;
  /** typedef names of structs (the C++ driver declares them as opaque types). */
  typedefs: string[];
}
interface Fn {
  ret: CType;
  retText: string;
  params: Var[];
  returnedVars: Set<string>;
}
interface Edit {
  start: number;
  end: number;
  text: string;
  close: boolean;
  depth: number;
  seq: number;
}

const STATEMENTS = new Set([
  'expression_statement', 'declaration', 'return_statement', 'if_statement', 'for_statement', 'while_statement',
  'do_statement', 'switch_statement', 'break_statement', 'continue_statement', 'goto_statement', 'compound_statement',
  'labeled_statement', 'case_statement',
]);
const named = (n: Node | null | undefined): Node[] => (n ? (n.namedChildren.filter(Boolean) as Node[]) : []);
const line = (n: Node) => n.startPosition.row + 1;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Name, pointer and array layers of a declarator. */
export function declInfo(d: Node | null): { name: string | null; ptr: number; dims: number; fn: boolean } {
  let ptr = 0;
  let dims = 0;
  let fn = false;
  for (let n: Node | null = d; n; ) {
    switch (n.type) {
      case 'identifier':
      case 'field_identifier':
      case 'type_identifier':
        return { name: n.text, ptr, dims, fn };
      case 'pointer_declarator':
      case 'abstract_pointer_declarator':
        ptr++;
        n = n.childForFieldName('declarator');
        break;
      case 'array_declarator':
        dims++;
        n = n.childForFieldName('declarator');
        break;
      case 'function_declarator':
        fn = true;
        n = n.childForFieldName('declarator');
        break;
      case 'init_declarator':
      case 'parenthesized_declarator':
      case 'attributed_declarator':
        n = n.childForFieldName('declarator') ?? named(n).find((c) => c.type.endsWith('declarator') || c.type === 'identifier') ?? null;
        break;
      default:
        return { name: null, ptr, dims, fn };
    }
  }
  return { name: null, ptr, dims, fn };
}

const baseOf = (typeNode: Node | null): string => (typeNode ? typeNode.text.replace(/\s+/g, ' ').trim() : 'int');

export function instrumentC(parser: Parser, src: string): CInstrumentResult {
  const tree = parser.parse(src);
  if (!tree) throw new CppInstrumentError('Could not parse the code.');
  const root = tree.rootNode;
  if (root.hasError) {
    const err = new CppInstrumentError('Syntax error (AlgoTrace could not parse this code).');
    err.parse = true;
    throw err;
  }
  const edits: Edit[] = [];
  let seq = 0;
  const insert = (pos: number, text: string, depth: number, close = false) => edits.push({ start: pos, end: pos, text, close, depth, seq: seq++ });
  const replace = (start: number, end: number, text: string, depth: number) => edits.push({ start, end, text, close: false, depth, seq: seq++ });
  const structs = new Map<string, Struct>();
  const functions = new Map<string, CFunctionSig>();
  const typedefs: string[] = [];

  // ---- user structs (and typedef'd structs)
  const addStruct = (body: Node, key: string, ctype: string, display: string, after: number) => {
    const fields: { name: string; type: CType }[] = [];
    for (const f of named(body)) {
      if (f.type !== 'field_declaration') continue;
      const base = baseOf(f.childForFieldName('type'));
      for (const d of f.childrenForFieldName('declarator').filter(Boolean) as Node[]) {
        const info = declInfo(d);
        if (info.name && !info.fn) fields.push({ name: info.name, type: { base, ptr: info.ptr, dims: info.dims } });
      }
    }
    const fn = `__at_x_${display.replace(/\W/g, '_')}`;
    const st: Struct = { key, ctype, display, fn, fields };
    structs.set(key, st);
    insert(after, ` static void ${fn}(const void*);`, 0);
    return st;
  };
  for (const c of named(root)) {
    if (c.type === 'struct_specifier' || (c.type === 'declaration' && c.childForFieldName('type')?.type === 'struct_specifier')) {
      const spec = c.type === 'struct_specifier' ? c : c.childForFieldName('type')!;
      const name = spec.childForFieldName('name')?.text;
      const body = spec.childForFieldName('body');
      // A bare `struct X {...};` node ends at `}`: put the prototype after the `;`.
      const after = c.type === 'struct_specifier' ? Math.max(c.endIndex, src.indexOf(';', c.endIndex) + 1) : c.endIndex;
      if (name && body && name !== 'ListNode' && name !== 'TreeNode') addStruct(body, `struct ${name}`, `struct ${name}`, name, after);
    } else if (c.type === 'type_definition') {
      const spec = c.childForFieldName('type');
      const alias = c.childForFieldName('declarator');
      if (spec?.type === 'struct_specifier' && alias?.type === 'type_identifier') {
        const body = spec.childForFieldName('body');
        const tag = spec.childForFieldName('name')?.text;
        typedefs.push(alias.text);
        if (body) {
          const st = addStruct(body, alias.text, alias.text, alias.text, c.endIndex);
          if (tag) structs.set(`struct ${tag}`, st);
        } else if (tag && structs.has(`struct ${tag}`)) structs.set(alias.text, structs.get(`struct ${tag}`)!);
      }
    }
  }
  const structOf = (base: string) => structs.get(base.replace(/^const\s+/, ''));

  // ---- one variable's registration
  const lookup = (scope: Scope, name: string): Var | undefined => {
    for (let s: Scope | null = scope; s; s = s.parent) {
      const v = s.vars.get(name);
      if (v) return v;
    }
    return undefined;
  };
  /** Address of an int size: `&numsSize` for an int, `returnSize` for an int*. */
  const sizeRef = (v: Var) => (v.type.ptr === 0 ? `&(${v.name})` : v.type.ptr === 1 ? `(${v.name})` : null);
  const colsRef = (v: Var) => (v.type.ptr === 1 ? `&(${v.name})` : v.type.ptr === 2 ? `(${v.name})` : null);
  const findSize = (scope: Scope, fn: Fn, name: string, pos: number, cols: boolean): string | null => {
    const names = cols ? [`${name}ColSize`, `${name}ColSizes`, `${name}ColumnSizes`] : [`${name}Size`, `${name}Len`, `${name}Length`, `${name}Count`, `${name}Sz`, `n${cap(name)}`];
    if (fn.returnedVars.has(name)) names.push(cols ? 'returnColumnSizes' : 'returnSize');
    for (const n of names) {
      const v = lookup(scope, n);
      if (v && (v.declEnd <= pos || v.declEnd === -1)) return cols ? colsRef(v) : sizeRef(v);
    }
    return null;
  };
  const reg = (scope: Scope, fn: Fn, v: Var, pos: number): string => {
    const n = JSON.stringify(v.name);
    const t = v.type;
    const st = structOf(t.base);
    const isNode = /^struct (ListNode|TreeNode)$/.test(t.base);
    // LeetCode's output parameters: show what they point at (the size, the column sizes).
    if (v.name === 'returnSize' && t.ptr === 1 && t.dims === 0) return `__AT_V(${n}, (*returnSize));`;
    if (v.name === 'returnColumnSizes' && t.ptr === 2 && t.dims === 0) {
      const rs = lookup(scope, 'returnSize');
      return rs ? `__AT_P(${n}, (*returnColumnSizes), ${sizeRef(rs)});` : '';
    }
    if (st) {
      if (t.ptr === 0 && t.dims === 0) return `__AT_SV(${n}, ${v.name}, ${st.fn}, "${st.display}");`;
      if (t.ptr === 1 && t.dims === 0) return `__AT_SP(${n}, ${v.name}, ${st.fn}, "${st.display}");`;
      const sz = t.ptr === 2 ? findSize(scope, fn, v.name, pos, false) : null;
      return sz ? `__AT_SPP(${n}, ${v.name}, ${sz}, ${st.fn}, "${st.display}");` : '';
    }
    if (t.dims === 1 && t.ptr === 0) return `__AT_A(${n}, ${v.name});`;
    if (t.dims === 2 && t.ptr === 0) return `__AT_A2(${n}, ${v.name});`;
    if (t.dims > 0) return '';
    if (t.ptr === 0) return `__AT_V(${n}, ${v.name});`;
    if (t.ptr === 1 && (isNode || /^(const )?char$/.test(t.base))) return `__AT_V(${n}, ${v.name});`;
    if (t.ptr === 1) {
      const sz = findSize(scope, fn, v.name, pos, false);
      return sz ? `__AT_P(${n}, ${v.name}, ${sz});` : `__AT_PTRV(${n}, ${v.name});`;
    }
    if (t.ptr === 2) {
      const sz = findSize(scope, fn, v.name, pos, false);
      if (sz && (isNode || /^(const )?char$/.test(t.base))) return `__AT_P(${n}, ${v.name}, ${sz});`;
      const cs = findSize(scope, fn, v.name, pos, true);
      if (sz && cs) return `__AT_P2(${n}, ${v.name}, ${sz}, ${cs});`;
      return `__AT_PTRV(${n}, ${v.name});`;
    }
    return '';
  };
  const snaps = (scope: Scope, fn: Fn, pos: number): string => {
    const parts: string[] = [];
    const seen = new Set<string>();
    for (let s: Scope | null = scope; s; s = s.parent) {
      for (const v of s.vars.values()) {
        if (seen.has(v.name)) continue;
        seen.add(v.name);
        if (v.declEnd <= pos) parts.push(reg(scope, fn, v, pos));
      }
    }
    return parts.filter(Boolean).join(' ');
  };
  const hookStmt = (scope: Scope, fn: Fn, ln: number, pos: number) =>
    `if (__at_c_L(&__atf, ${ln})) { __at_c_snap_begin(&__atf); ${snaps(scope, fn, pos)} __at_c_snap_end(&__atf); }`;
  const child = (scope: Scope): Scope => ({ parent: scope, vars: new Map() });
  const declare = (scope: Scope, d: Node) => {
    const base = baseOf(d.childForFieldName('type'));
    for (const x of d.childrenForFieldName('declarator').filter(Boolean) as Node[]) {
      const info = declInfo(x);
      if (info.name && !info.fn) scope.vars.set(info.name, { name: info.name, declEnd: d.endIndex, type: { base, ptr: info.ptr, dims: info.dims } });
    }
  };

  const walkBlock = (block: Node, scope: Scope, fn: Fn, depth: number, countHeadLine?: number) => {
    const inner = child(scope);
    if (countHeadLine !== undefined) insert(block.startIndex + 1, hookStmt(inner, fn, countHeadLine, block.startIndex), depth + 1);
    for (const s of named(block)) walkStatement(s, inner, fn, depth + 1, true);
  };
  const wrapBody = (s: Node, scope: Scope, fn: Fn, depth: number, countHeadLine?: number, parentLine?: number) => {
    if (s.type === 'compound_statement') return walkBlock(s, scope, fn, depth, countHeadLine);
    insert(s.startIndex, `{${parentLine === line(s) && countHeadLine === undefined ? '' : hookStmt(scope, fn, line(s), s.startIndex)}`, depth);
    walkStatement(s, scope, fn, depth + 1, false);
    insert(s.endIndex, '}', depth, true);
  };
  const loopTest = (cond: Node, scope: Scope, fn: Fn, depth: number, ln: number) => {
    // GNU statement expression: the hook runs every time the condition is evaluated.
    insert(cond.startIndex, `(({ ${hookStmt(scope, fn, ln, cond.startIndex)} }), (`, depth);
    insert(cond.endIndex, '))', depth, true);
  };

  const walkStatement = (s: Node, scope: Scope, fn: Fn, depth: number, inList: boolean) => {
    if (!STATEMENTS.has(s.type)) return;
    const testHooked = (s.type === 'for_statement' && !!s.childForFieldName('condition')) || s.type === 'while_statement';
    if (inList && !testHooked && s.type !== 'compound_statement' && s.type !== 'labeled_statement' && s.type !== 'case_statement') {
      insert(s.startIndex, hookStmt(scope, fn, line(s), s.startIndex), depth);
    }
    switch (s.type) {
      case 'compound_statement':
        return walkBlock(s, scope, fn, depth);
      case 'declaration':
        return declare(scope, s);
      case 'if_statement': {
        const cons = s.childForFieldName('consequence');
        if (cons) wrapBody(cons, scope, fn, depth, undefined, line(s));
        const alt = s.childForFieldName('alternative');
        const altStmt = alt ? named(alt).at(-1) : null;
        if (altStmt) wrapBody(altStmt, scope, fn, depth, undefined, line(alt!));
        return;
      }
      case 'for_statement': {
        const inner = child(scope);
        const init = s.childForFieldName('initializer');
        if (init?.type === 'declaration') declare(inner, init);
        const cond = s.childForFieldName('condition');
        if (cond) loopTest(cond, inner, fn, depth, line(s));
        const body = s.childForFieldName('body');
        if (body) wrapBody(body, inner, fn, depth, cond ? undefined : line(s));
        return;
      }
      case 'while_statement': {
        const cond = s.childForFieldName('condition');
        const e = cond ? named(cond)[0] : null;
        if (e) loopTest(e, scope, fn, depth, line(s));
        const body = s.childForFieldName('body');
        if (body) wrapBody(body, scope, fn, depth);
        return;
      }
      case 'do_statement': {
        const body = s.childForFieldName('body');
        if (body) wrapBody(body, scope, fn, depth);
        const cond = s.childForFieldName('condition');
        const e = cond ? named(cond)[0] : null;
        if (e) loopTest(e, scope, fn, depth, line(e));
        return;
      }
      case 'switch_statement': {
        const body = s.childForFieldName('body');
        if (body) {
          const inner = child(scope);
          for (const c of named(body)) walkStatement(c, inner, fn, depth + 1, true);
        }
        return;
      }
      case 'case_statement': {
        const value = s.childForFieldName('value');
        for (const st of named(s)) if (st.id !== value?.id) walkStatement(st, scope, fn, depth, true);
        return;
      }
      case 'labeled_statement': {
        const st = named(s).find((c) => STATEMENTS.has(c.type));
        if (st) walkStatement(st, scope, fn, depth, true);
        return;
      }
      case 'return_statement':
        return walkReturn(s, scope, fn, depth);
    }
  };

  /** How to record a returned value of the function's return type (in variable `__atr`). */
  const retRecord = (scope: Scope, fn: Fn): string => {
    const t = fn.ret;
    const st = structOf(t.base);
    if (st && t.ptr === 1) return `__at_c_ret(&__atf, AT_SPTR, 0, &__atr, 0, 0, ${st.fn}, "${st.display}");`;
    if (t.ptr === 0 || (t.ptr === 1 && (/^struct (ListNode|TreeNode)$/.test(t.base) || /^(const )?char$/.test(t.base)))) {
      return `__at_c_ret(&__atf, __AT_K(__atr), 0, &__atr, 0, 0, 0, 0);`;
    }
    const rs = lookup(scope, 'returnSize');
    if (t.ptr === 1 && rs) return `__at_c_ret(&__atf, AT_PARR, __AT_K(__atr[0]), &__atr, ${sizeRef(rs)}, 0, 0, 0);`;
    const rc = lookup(scope, 'returnColumnSizes');
    if (t.ptr === 2 && rs && rc) return `__at_c_ret(&__atf, AT_PARR2, __AT_K(__atr[0][0]), &__atr, ${sizeRef(rs)}, ${colsRef(rc)}, 0, 0);`;
    return `__at_c_ret(&__atf, AT_PTR, 0, &__atr, 0, 0, 0, 0);`;
  };
  const walkReturn = (s: Node, scope: Scope, fn: Fn, depth: number) => {
    const expr = named(s).find((c) => c.type !== 'comment') ?? null;
    if (expr && fn.retText !== 'void') {
      replace(s.startIndex, expr.startIndex, `{${fn.retText} __atr = `, depth + 1);
      insert(expr.endIndex, `; ${retRecord(scope, fn)} __at_c_leave(&__atf); return __atr; }`, depth + 1, true);
    } else {
      replace(s.startIndex, s.startIndex + 'return'.length, '{__at_c_leave(&__atf); return', depth + 1);
      insert(s.endIndex, '}', depth + 1, true);
    }
  };

  const walkFunction = (f: Node) => {
    const body = f.childForFieldName('body');
    if (!body) return;
    const typeNode = f.childForFieldName('type');
    const decl = f.childForFieldName('declarator');
    const info = declInfo(decl);
    let fd: Node | null = decl;
    while (fd && fd.type !== 'function_declarator') fd = fd.childForFieldName('declarator');
    const name = fd?.childForFieldName('declarator')?.text ?? info.name ?? 'function';
    const ret: CType = { base: baseOf(typeNode), ptr: info.ptr, dims: 0 };
    const retText = ret.base + '*'.repeat(ret.ptr);
    const scope: Scope = { parent: null, vars: new Map() };
    const params: Var[] = [];
    for (const p of named(fd?.childForFieldName('parameters'))) {
      if (p.type !== 'parameter_declaration') continue;
      const pi = declInfo(p.childForFieldName('declarator'));
      if (!pi.name) continue;
      // An array parameter is a pointer.
      const v: Var = { name: pi.name, declEnd: -1, type: { base: baseOf(p.childForFieldName('type')), ptr: pi.ptr + pi.dims, dims: 0 } };
      params.push(v);
      scope.vars.set(v.name, v);
    }
    const returnedVars = new Set<string>();
    for (const r of body.descendantsOfType('return_statement')) {
      const e = r ? named(r)[0] : null;
      if (e?.type === 'identifier') returnedVars.add(e.text);
    }
    const fnInfo: Fn = { ret, retText, params, returnedVars };
    functions.set(name, { name, signature: src.slice(f.startIndex, body.startIndex).trim(), ret, params: params.map((p) => ({ name: p.name, type: p.type })) });
    const ln = line(f);
    insert(body.startIndex + 1, `__AT_FN(${JSON.stringify(name)}, ${ln}); __at_c_snap_begin(&__atf); ${snaps(scope, fnInfo, body.startIndex)} __at_c_call(&__atf);`, 1);
    const inner = child(scope);
    for (const s of named(body)) walkStatement(s, inner, fnInfo, 2, true);
    if (retText === 'void') insert(body.endIndex - 1, '__at_c_leave(&__atf);', 1);
  };

  for (const c of named(root)) if (c.type === 'function_definition') walkFunction(c);

  // ---- struct field writers, after the solution's last line
  const fieldReg = (st: Struct, f: { name: string; type: CType }): string => {
    const a = `&(__x->${f.name})`;
    const n = JSON.stringify(f.name);
    const t = f.type;
    const sub = structOf(t.base);
    if (sub && t.ptr === 1) return `__at_c_field(${n}, AT_SPTR, 0, ${a}, 0, 0, 0, 0, ${sub.fn}, "${sub.display}");`;
    if (sub && t.ptr === 0) return `__at_c_field(${n}, AT_SVAL, 0, ${a}, 0, 0, 0, 0, ${sub.fn}, "${sub.display}");`;
    if (t.dims === 1 && t.ptr === 0) return `__at_c_field(${n}, AT_ARR, __AT_K(__x->${f.name}[0]), __x->${f.name}, 0, 0, (long)(sizeof(__x->${f.name}) / sizeof(__x->${f.name}[0])), 0, 0, 0);`;
    if (t.dims > 0) return '';
    if (t.ptr === 0 || /^struct (ListNode|TreeNode)$/.test(t.base) || /^(const )?char$/.test(t.base)) {
      return t.ptr <= 1 ? `__at_c_field(${n}, __AT_K(__x->${f.name}), 0, ${a}, 0, 0, 0, 0, 0, 0);` : '';
    }
    if (t.ptr === 1) {
      const size = st.fields.find((g) => g.type.ptr === 0 && g.type.dims === 0 && [`${f.name}Size`, `${f.name}Len`, `${f.name}Count`, 'size', 'len', 'length', 'count', 'n'].includes(g.name));
      if (size) return `__at_c_field(${n}, AT_PARR, __AT_K(__x->${f.name}[0]), ${a}, &(__x->${size.name}), 0, 0, 0, 0, 0);`;
    }
    return `__at_c_field(${n}, AT_PTR, 0, ${a}, 0, 0, 0, 0, 0, 0);`;
  };
  const writers = [...new Set(structs.values())]
    .map((st) => `static void ${st.fn}(const void* __p) { const ${st.ctype}* __x = (const ${st.ctype}*)__p; ${st.fields.map((f) => fieldReg(st, f)).join(' ')} }`)
    .join(' ');

  edits.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    if (a.close !== b.close) return a.close ? -1 : 1;
    if (a.close) return b.depth - a.depth || b.seq - a.seq;
    return a.depth - b.depth || a.seq - b.seq;
  });
  let out = '';
  let at = 0;
  for (const e of edits) {
    if (e.start < at) continue;
    out += src.slice(at, e.start) + e.text;
    at = e.end;
  }
  out += src.slice(at);
  // On a new line after the code (a last line may be a // comment); only lines after the solution move.
  out = out + '\n' + writers + '\n';
  return { code: out, functions, typedefs };
}
