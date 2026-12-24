// C++ source -> instrumented source for the in-browser Clang tracer. Pure apart from the
// tree-sitter parser it is given (web-tree-sitter, C++ grammar).
//
// Hooks are inserted as text and never contain newlines, so every line keeps its number:
//   function body:      {__AT_FN("name", line, __v("a", a); __v("this", *this););
//   before statements:  __AT_L(line, __v("i", i); __v("nums", nums););
//   loop tests:         for (...; (__AT_L(line, ...), (cond)); ...)
//   returns:            {T __atr = expr; return __atf.ret(std::move(__atr)); };
//   function end:       __AT_END(line, ...params);  (so a fall-through return never reads dead locals)
//   classes:            {friend void __at_expand(::__at::Enc& __e, const C& __x) { __e.f("val", __x.val); ... }
// Values are written by templates (algotrace.hpp), so no types are needed here except a
// function's written return type (to capture the returned value).
import type { Node, Parser } from 'web-tree-sitter';

export class CppInstrumentError extends Error {
  /** true: tree-sitter couldn't parse it (let the compiler explain the real error). */
  parse = false;
}

interface Var {
  name: string;
  declEnd: number;
  fn: number;
}
interface Scope {
  parent: Scope | null;
  vars: Map<string, Var>;
}
interface Fn {
  id: number;
  lambda: boolean;
  refs: Set<string>;
  hasThis: boolean;
  /** The written return type, or null when unknown (auto, references) or void. */
  retType: string | null;
  params: string[];
  scope: Scope;
}
interface Edit {
  start: number;
  end: number; // == start for insertions
  text: string;
  close: boolean;
  depth: number;
  seq: number;
}

const STATEMENTS = new Set([
  'expression_statement', 'declaration', 'return_statement', 'if_statement', 'for_statement', 'for_range_loop',
  'while_statement', 'do_statement', 'switch_statement', 'break_statement', 'continue_statement', 'goto_statement',
  'throw_statement', 'compound_statement', 'labeled_statement', 'try_statement', 'co_return_statement',
]);

const named = (n: Node | null | undefined): Node[] => (n ? (n.namedChildren.filter(Boolean) as Node[]) : []);
const line = (n: Node) => n.startPosition.row + 1;

/** The identifier a declarator declares: `x`, `*p`, `&r`, `a[5]`, `x = 1`. */
function declName(d: Node | null): string | null {
  for (let n: Node | null = d; n; ) {
    switch (n.type) {
      case 'identifier':
      case 'field_identifier':
        return n.text;
      case 'init_declarator':
      case 'pointer_declarator':
      case 'reference_declarator':
      case 'array_declarator':
      case 'parenthesized_declarator':
      case 'attributed_declarator':
        n = n.childForFieldName('declarator') ?? named(n).find((c) => c.type.endsWith('declarator') || c.type === 'identifier' || c.type === 'field_identifier') ?? null;
        break;
      default:
        return null;
    }
  }
  return null;
}

/** Names declared by a declaration (skips function prototypes). */
function declaredNames(d: Node): string[] {
  const out: string[] = [];
  for (const c of d.childrenForFieldName('declarator').filter(Boolean) as Node[]) {
    if (c.type === 'function_declarator') continue;
    if (c.type === 'structured_binding_declarator') {
      for (const id of named(c)) if (id.type === 'identifier') out.push(id.text);
      continue;
    }
    if (c.type === 'reference_declarator') {
      const sb = named(c).find((x) => x.type === 'structured_binding_declarator');
      if (sb) {
        for (const id of named(sb)) if (id.type === 'identifier') out.push(id.text);
        continue;
      }
    }
    const inner = c.type === 'init_declarator' ? c.childForFieldName('declarator') : c;
    if (inner?.type === 'function_declarator') continue;
    const n = declName(c);
    if (n) out.push(n);
  }
  return out;
}

function identifiers(n: Node, out = new Set<string>()): Set<string> {
  if (n.type === 'identifier') out.add(n.text);
  for (const c of named(n)) identifiers(c, out);
  return out;
}

export interface CppInstrumentResult {
  code: string;
  /** Names of classes/structs defined in the code (design problems call one of them). */
  classes: string[];
}

export function instrumentCpp(parser: Parser, src: string): CppInstrumentResult {
  const tree = parser.parse(src);
  if (!tree) throw new CppInstrumentError('Could not parse the code.');
  const root = tree.rootNode;
  if (root.hasError) {
    const bad = findError(root);
    const err = new CppInstrumentError(`Syntax error on line ${bad ? line(bad) : '?'} (AlgoTrace could not parse this code).`);
    err.parse = true;
    throw err;
  }
  const edits: Edit[] = [];
  let seq = 0;
  const insert = (pos: number, text: string, depth: number, close = false) => edits.push({ start: pos, end: pos, text, close, depth, seq: seq++ });
  const replace = (start: number, end: number, text: string, depth: number) => edits.push({ start, end, text, close: false, depth, seq: seq++ });
  const classes: string[] = [];
  let nextFn = 1;

  const snaps = (scope: Scope, fn: Fn, pos: number): string => {
    const parts: string[] = [];
    const seen = new Set<string>();
    for (let s: Scope | null = scope; s; s = s.parent) {
      for (const v of s.vars.values()) {
        if (seen.has(v.name)) continue;
        seen.add(v.name);
        if (v.fn === fn.id) {
          if (v.declEnd <= pos) parts.push(`__v("${v.name}", ${v.name});`);
        } else if (v.fn !== 0 && fn.lambda && fn.refs.has(v.name)) {
          parts.push(`__v("${v.name}", ${v.name});`); // captured by the lambda
        }
      }
    }
    if (fn.hasThis) parts.push('__v("this", *this);');
    return parts.join(' ');
  };
  const hook = (scope: Scope, fn: Fn, ln: number, pos: number) => `__AT_L(${ln}, ${snaps(scope, fn, pos)});`;
  const child = (scope: Scope): Scope => ({ parent: scope, vars: new Map() });
  const declare = (scope: Scope, names: string[], declEnd: number, fn: number) => {
    for (const name of names) scope.vars.set(name, { name, declEnd, fn });
  };

  // ---- expressions: only lambdas inside them need work
  const walkExpr = (n: Node, scope: Scope, fn: Fn | null, depth: number) => {
    if (n.type === 'lambda_expression') return walkFunction(n, scope, depth, { lambda: true });
    for (const c of named(n)) walkExpr(c, scope, fn, depth);
  };

  const walkBlock = (block: Node, scope: Scope, fn: Fn, depth: number, countHeadLine?: number) => {
    const inner = child(scope);
    if (countHeadLine !== undefined) insert(block.startIndex + 1, hook(inner, fn, countHeadLine, block.startIndex), depth + 1);
    for (const s of named(block)) walkStatement(s, inner, fn, depth + 1, true);
  };

  /**
   * A body that may lack braces: wrap it so the hook can go in front. `sameLineOk` (if/else):
   * a body on the same line as its `if` needs no second hook for that line.
   */
  const wrapBody = (s: Node, scope: Scope, fn: Fn, depth: number, countHeadLine?: number, parentLine?: number) => {
    if (s.type === 'compound_statement') return walkBlock(s, scope, fn, depth, countHeadLine);
    const h = parentLine === line(s) ? '' : hook(scope, fn, line(s), s.startIndex);
    insert(s.startIndex, `{${h}`, depth);
    walkStatement(s, scope, fn, depth + 1, false);
    insert(s.endIndex, '}', depth, true);
  };

  const loopTest = (cond: Node, scope: Scope, fn: Fn, depth: number, ln: number) => {
    insert(cond.startIndex, `(__AT_L(${ln}, ${snaps(scope, fn, cond.startIndex)}), (`, depth);
    walkExpr(cond, scope, fn, depth + 1);
    insert(cond.endIndex, '))', depth, true);
  };

  const walkStatement = (s: Node, scope: Scope, fn: Fn, depth: number, inList: boolean) => {
    if (!STATEMENTS.has(s.type)) {
      if (s.type === 'case_statement') return walkCase(s, scope, fn, depth);
      return walkExpr(s, scope, fn, depth); // comments, attributes, ...
    }
    const testHooked = (s.type === 'for_statement' && !!s.childForFieldName('condition')) || (s.type === 'while_statement' && s.childForFieldName('condition')?.childForFieldName('value')?.type !== 'declaration');
    if (inList && s.type !== 'compound_statement' && s.type !== 'labeled_statement' && !testHooked) {
      if (!(s.type === 'declaration' && declaredNames(s).length === 0 && !s.text.includes('='))) insert(s.startIndex, hook(scope, fn, line(s), s.startIndex), depth);
    }
    switch (s.type) {
      case 'compound_statement':
        return walkBlock(s, scope, fn, depth);
      case 'declaration':
        for (const c of named(s)) walkExpr(c, scope, fn, depth);
        declare(scope, declaredNames(s), s.endIndex, fn.id);
        return;
      case 'if_statement': {
        const inner = child(scope);
        const cond = s.childForFieldName('condition');
        if (cond) walkCondition(cond, inner, fn, depth);
        const cons = s.childForFieldName('consequence');
        if (cons) wrapBody(cons, inner, fn, depth, undefined, line(s));
        const alt = s.childForFieldName('alternative');
        const altStmt = alt ? named(alt).at(-1) : null;
        if (altStmt) wrapBody(altStmt, inner, fn, depth, undefined, line(alt!));
        return;
      }
      case 'for_statement': {
        const inner = child(scope);
        const init = s.childForFieldName('initializer');
        if (init) {
          walkExpr(init, inner, fn, depth);
          if (init.type === 'declaration') declare(inner, declaredNames(init), init.endIndex, fn.id);
        }
        const cond = s.childForFieldName('condition');
        if (cond) loopTest(cond, inner, fn, depth, line(s));
        const upd = s.childForFieldName('update');
        if (upd) walkExpr(upd, inner, fn, depth);
        const body = s.childForFieldName('body');
        if (body) wrapBody(body, inner, fn, depth, cond ? undefined : line(s));
        return;
      }
      case 'for_range_loop': {
        const inner = child(scope);
        const right = s.childForFieldName('right');
        if (right) walkExpr(right, scope, fn, depth);
        const d = s.childForFieldName('declarator');
        const names: string[] = [];
        if (d) {
          const sb = d.type === 'structured_binding_declarator' ? d : named(d).find((x) => x.type === 'structured_binding_declarator');
          if (sb) for (const id of named(sb)) id.type === 'identifier' && names.push(id.text);
          else {
            const n = declName(d);
            if (n) names.push(n);
          }
        }
        declare(inner, names, (right ?? s).endIndex, fn.id);
        const body = s.childForFieldName('body');
        if (body) wrapBody(body, inner, fn, depth, line(s));
        return;
      }
      case 'while_statement': {
        const inner = child(scope);
        const cond = s.childForFieldName('condition');
        const value = cond?.childForFieldName('value');
        if (value && value.type !== 'declaration') loopTest(value, inner, fn, depth, line(s));
        else if (cond) walkCondition(cond, inner, fn, depth);
        const body = s.childForFieldName('body');
        if (body) wrapBody(body, inner, fn, depth, value && value.type !== 'declaration' ? undefined : line(s));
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
        const cond = s.childForFieldName('condition');
        if (cond) walkCondition(cond, scope, fn, depth);
        const body = s.childForFieldName('body');
        if (body) {
          const inner = child(scope);
          for (const c of named(body)) walkStatement(c, inner, fn, depth + 1, true);
        }
        return;
      }
      case 'labeled_statement': {
        const st = named(s).find((c) => STATEMENTS.has(c.type));
        if (st) walkStatement(st, scope, fn, depth, true);
        return;
      }
      case 'return_statement':
        return walkReturn(s, scope, fn, depth);
      case 'try_statement':
        throw new CppInstrumentError(`Line ${line(s)}: try/catch is not supported (AlgoTrace compiles without exceptions).`);
      default:
        for (const c of named(s)) walkExpr(c, scope, fn, depth);
    }
  };

  const walkCase = (c: Node, scope: Scope, fn: Fn, depth: number) => {
    const value = c.childForFieldName('value');
    for (const st of named(c)) {
      if (st.id === value?.id) continue;
      walkStatement(st, scope, fn, depth, true);
    }
  };

  /** `(init; value)` of if/while/switch: declarations there are scoped to the statement. */
  const walkCondition = (cond: Node, scope: Scope, fn: Fn, depth: number) => {
    const init = cond.childForFieldName('initializer');
    const decl = init ? named(init).find((x) => x.type === 'declaration') : null;
    if (decl) {
      walkExpr(decl, scope, fn, depth);
      declare(scope, declaredNames(decl), decl.endIndex, fn.id);
    }
    const value = cond.childForFieldName('value');
    if (value) {
      walkExpr(value, scope, fn, depth);
      if (value.type === 'declaration') declare(scope, declaredNames(value), value.endIndex, fn.id);
    }
  };

  const walkReturn = (s: Node, scope: Scope, fn: Fn, depth: number) => {
    const expr = named(s).find((c) => c.type !== 'comment') ?? null;
    if (expr) walkExpr(expr, scope, fn, depth + 1);
    if (expr && fn.retType) {
      // {T __atr = expr; return __atf.ret(std::move(__atr)); };
      replace(s.startIndex, expr.startIndex, `{${fn.retType} __atr = `, depth + 1);
      insert(expr.endIndex, '; return __atf.ret(std::move(__atr)); }', depth + 1, true);
    } else {
      // Unknown or void return type: record the return without its value.
      replace(s.startIndex, s.startIndex + 'return'.length, '{__atf.ret_void(); return', depth + 1);
      insert(s.endIndex, '}', depth + 1, true);
    }
  };

  /** Return type as written, for capturing the returned value; null when it can't be named safely. */
  const returnType = (f: Node, declChain: Node[]): string | null => {
    let t: string | null = null;
    const trailing = (n: Node) => n.descendantsOfType('trailing_return_type')[0];
    const tr = f.type === 'lambda_expression' ? trailing(f.childForFieldName('declarator') ?? f) : declChain.length ? trailing(declChain.at(-1)!) : undefined;
    if (tr) t = named(tr)[0]?.text ?? null;
    else if (f.type !== 'lambda_expression') {
      const type = f.childForFieldName('type');
      if (!type) return null; // constructor / destructor
      t = type.text;
    }
    if (!t || /\bauto\b|decltype/.test(t) || t === 'void') return null;
    for (const d of declChain) {
      if (d.type === 'reference_declarator') return null;
      if (d.type === 'pointer_declarator') t += '*';
    }
    return t;
  };

  const walkFunction = (f: Node, outer: Scope, depth: number, o: { lambda?: boolean; member?: boolean; className?: string } = {}) => {
    const body = f.childForFieldName('body');
    if (!body || body.type !== 'compound_statement') return;
    // declarator chain down to the function_declarator: pointer_declarator > function_declarator
    const chain: Node[] = [];
    let d = f.childForFieldName('declarator');
    while (d && d.type !== 'function_declarator' && d.type !== 'abstract_function_declarator') {
      chain.push(d);
      d = d.childForFieldName('declarator') ?? named(d).find((x) => x.type.endsWith('declarator')) ?? null;
    }
    const nameNode = d?.childForFieldName('declarator');
    const qualified = nameNode?.type === 'qualified_identifier';
    let name = o.lambda ? lambdaName(f) : (qualified ? nameNode!.childForFieldName('name')?.text : nameNode?.text) ?? 'function';
    if (name === o.className) name = `${o.className}`; // constructor
    const isStatic = named(f).some((c) => c.type === 'storage_class_specifier' && c.text === 'static');
    const id = nextFn++;
    const scope = child(outer);
    const params: string[] = [];
    const plist = d?.childForFieldName('parameters');
    for (const p of named(plist)) {
      if (!p.type.endsWith('parameter_declaration')) continue;
      const n = declName(p.childForFieldName('declarator'));
      if (n) params.push(n);
    }
    const fn: Fn = {
      id, lambda: !!o.lambda, refs: identifiers(body), hasThis: !o.lambda && (o.member || qualified) && !isStatic,
      retType: returnType(f, chain), params, scope,
    };
    declare(scope, params, body.startIndex, id);
    const ln = line(f);
    insert(body.startIndex + 1, `__AT_FN(${JSON.stringify(name)}, ${ln}, ${snaps(scope, fn, body.startIndex)});`, depth + 1);
    const inner = child(scope);
    for (const s of named(body)) walkStatement(s, inner, fn, depth + 2, true);
    // Reset the snapshot to the parameters before falling off the end of the function. An
    // "open" edit at depth+1 sorts after __AT_FN when the body is empty (`{}`), and after
    // whatever the last statement closes.
    insert(body.endIndex - 1, `__AT_END(${body.endPosition.row + 1}, ${snaps(scope, fn, body.startIndex)});`, depth + 1);
  };

  const lambdaName = (l: Node): string => {
    const p = l.parent;
    if (p?.type === 'init_declarator') return declName(p.childForFieldName('declarator')) ?? '<lambda>';
    if (p?.type === 'assignment_expression') return p.childForFieldName('left')?.text ?? '<lambda>';
    return '<lambda>';
  };

  const walkClass = (c: Node, scope: Scope, depth: number, templated: boolean) => {
    const name = c.childForFieldName('name')?.text;
    const body = c.childForFieldName('body');
    if (!body) return;
    if (name) classes.push(name);
    const fields: string[] = [];
    for (const m of named(body)) {
      if (m.type === 'field_declaration') {
        if (named(m).some((x) => x.type === 'storage_class_specifier' && x.text === 'static')) continue;
        for (const dcl of m.childrenForFieldName('declarator').filter(Boolean) as Node[]) {
          if (dcl.type === 'function_declarator') continue;
          const n = declName(dcl);
          if (n) fields.push(n);
        }
        for (const x of named(m)) if (x.type === 'class_specifier' || x.type === 'struct_specifier') walkClass(x, scope, depth + 1, templated);
      } else if (m.type === 'function_definition') walkFunction(m, scope, depth + 1, { member: true, className: name });
      else if (m.type === 'template_declaration') {
        for (const x of named(m)) if (x.type === 'function_definition') walkFunction(x, scope, depth + 1, { member: true, className: name });
      } else if (m.type === 'declaration') {
        // e.g. a nested struct declared as a member type
        for (const x of named(m)) if (x.type === 'class_specifier' || x.type === 'struct_specifier') walkClass(x, scope, depth + 1, templated);
      }
    }
    if (name && !templated && c.type !== 'union_specifier') {
      const body2 = fields.map((f) => `__e.f("${f}", __x.${f});`).join(' ');
      insert(body.startIndex + 1, `friend void __at_expand(::__at::Enc& __e, const ${name}& __x) { ${body2} }`, depth + 1);
    }
  };

  const walkTop = (n: Node, scope: Scope, depth: number, templated = false) => {
    for (const c of named(n)) {
      switch (c.type) {
        case 'function_definition':
          walkFunction(c, scope, depth);
          break;
        case 'class_specifier':
        case 'struct_specifier':
          walkClass(c, scope, depth, templated);
          break;
        case 'template_declaration':
          walkTop(c, scope, depth, true);
          break;
        case 'namespace_definition':
        case 'declaration_list':
          walkTop(c, scope, depth, templated);
          break;
        case 'declaration':
        case 'type_definition':
          for (const x of named(c)) {
            if (x.type === 'class_specifier' || x.type === 'struct_specifier') walkClass(x, scope, depth, templated);
            else walkExprTop(x, scope, depth);
          }
          break;
        default:
          walkExprTop(c, scope, depth);
      }
    }
  };
  const walkExprTop = (n: Node, scope: Scope, depth: number) => {
    if (n.type === 'lambda_expression') return walkFunction(n, scope, depth, { lambda: true });
    for (const c of named(n)) walkExprTop(c, scope, depth);
  };

  const top: Scope = { parent: null, vars: new Map() };
  walkTop(root, top, 0);

  // ---- apply edits (insertions and replacements), keeping nesting order at equal positions
  edits.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    if (a.close !== b.close) return a.close ? -1 : 1;
    if (a.close) return b.depth - a.depth || b.seq - a.seq;
    return a.depth - b.depth || a.seq - b.seq;
  });
  let out = '';
  let at = 0;
  for (const e of edits) {
    if (e.start < at) continue; // overlapping replacement (shouldn't happen)
    out += src.slice(at, e.start) + e.text;
    at = e.end;
  }
  out += src.slice(at);
  if (out.split('\n').length !== src.split('\n').length) throw new CppInstrumentError('internal: instrumentation changed line count');
  return { code: out, classes };
}

function findError(n: Node): Node | null {
  if (n.type === 'ERROR' || n.isMissing) return n;
  for (const c of n.children) {
    if (!c) continue;
    const e = c.hasError ? findError(c) : null;
    if (e) return e;
  }
  return null;
}
