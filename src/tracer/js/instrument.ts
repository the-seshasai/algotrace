// JavaScript source -> instrumented source for the QuickJS tracer. Pure (no DOM, no eval).
//
// Hooks are inserted as text at exact positions and never contain newlines, so every line of
// the user's code keeps its line number (error lines and recorded lines stay right).
//   before each statement in a function:   __t.L(line)&&__t.S(()=>({a, b:__t.tv(()=>b)}));
//   in loop tests:                         while((__t.L(line)&&__t.S(..), (test)))
//   function bodies:                       { const __fN=__t.E("name",line,()=>({params}));try{ ...
//                                          }catch(__e){__t.X(__fN,__e);throw __e}finally{__t.P(__fN)} }
//   returns:                               return __t.R(__fN,(expr));
//   catch clauses:                         catch(e){__t.K(e); ...   (rethrows the tracer's stop signal)
// Top-level code (defining the solution) is not traced, like Python's exec of the module.
// The snapshot (__t.S's closure) is only created when the runtime asks for it (recording or
// loop-state hashing), so counting-only runs stay fast.
import { parse, type Node } from 'acorn';

export interface InstrumentResult {
  code: string;
  /** Top-level names to hand to the runtime (functions, classes, vars): `class X` is not on globalThis. */
  exports: string[];
}

export class InstrumentError extends Error {}

// ---- minimal ESTree typing ----
type N = Node & Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

interface Binding {
  name: string;
  kind: 'var' | 'let' | 'const' | 'param' | 'catch' | 'fn' | 'class';
  declEnd: number; // position after which the binding is initialised
  fid: number;
}

interface Scope {
  parent: Scope | null;
  bindings: Map<string, Binding>;
  fid: number;
}

interface Fn {
  id: number;
  refs: Set<string>;
  usesThis: boolean;
  arrow: boolean;
}

interface Edit {
  pos: number;
  text: string;
  close: boolean;
  depth: number;
  seq: number;
}

const FUNCTION_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const SKIP_KEYS = new Set(['type', 'start', 'end', 'loc', 'range']);

function children(n: N): N[] {
  const out: N[] = [];
  for (const k of Object.keys(n)) {
    if (SKIP_KEYS.has(k)) continue;
    const v = n[k];
    if (Array.isArray(v)) for (const x of v) x && typeof x.type === 'string' && out.push(x);
    else if (v && typeof v === 'object' && typeof v.type === 'string') out.push(v);
  }
  return out;
}

/** Identifiers bound by a pattern (`a`, `{x, y: [z]}`, `...rest`, `a = 1`). */
function patternNames(p: N | null | undefined, out: string[] = []): string[] {
  if (!p) return out;
  switch (p.type) {
    case 'Identifier':
      out.push(p.name);
      break;
    case 'ObjectPattern':
      for (const prop of p.properties) patternNames(prop.type === 'RestElement' ? prop.argument : prop.value, out);
      break;
    case 'ArrayPattern':
      for (const el of p.elements) patternNames(el, out);
      break;
    case 'RestElement':
      patternNames(p.argument, out);
      break;
    case 'AssignmentPattern':
      patternNames(p.left, out);
      break;
  }
  return out;
}

/** Names referenced in a function (any depth), and whether it uses `this` (not through a nested normal function). */
function scanFunction(fnNode: N): { refs: Set<string>; usesThis: boolean } {
  const refs = new Set<string>();
  let usesThis = false;
  const visit = (n: N, ownThis: boolean) => {
    if (n.type === 'ThisExpression' && ownThis) usesThis = true;
    if (n.type === 'Identifier') refs.add(n.name);
    for (const [k, v] of Object.entries(n)) {
      if (SKIP_KEYS.has(k) || !v || typeof v !== 'object') continue;
      // `obj.prop` and `{ key: v }`: the property name is not a variable reference.
      if (n.type === 'MemberExpression' && k === 'property' && !n.computed) continue;
      if ((n.type === 'Property' || n.type === 'MethodDefinition' || n.type === 'PropertyDefinition') && k === 'key' && !n.computed) continue;
      const kids: N[] = Array.isArray(v) ? v.filter((x) => x && typeof x.type === 'string') : typeof (v as N).type === 'string' ? [v as N] : [];
      for (const c of kids) {
        const nestedNormalFn = c.type === 'FunctionExpression' || c.type === 'FunctionDeclaration';
        visit(c, ownThis && !nestedNormalFn);
      }
    }
  };
  for (const p of fnNode.params) visit(p, true);
  visit(fnNode.body, true);
  return { refs, usesThis };
}

/** A readable name for a function node, from its context. */
function fnName(node: N, parent: N | null, grand: N | null): string {
  if (node.id?.name) return node.id.name;
  if (parent?.type === 'ParenthesizedExpression') return fnName(node, grand, null);
  if (parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier') return parent.id.name;
  if (parent?.type === 'AssignmentExpression') {
    const l = parent.left;
    if (l.type === 'Identifier') return l.name;
    if (l.type === 'MemberExpression' && !l.computed && l.property.type === 'Identifier') return l.property.name;
  }
  if ((parent?.type === 'Property' || parent?.type === 'MethodDefinition' || parent?.type === 'PropertyDefinition') && !parent.computed) {
    if (parent.type === 'MethodDefinition' && parent.kind === 'constructor') {
      return grand?.id?.name ? `${grand.id.name}.constructor` : 'constructor';
    }
    const k = parent.key;
    return k.type === 'Identifier' ? k.name : String(k.value);
  }
  return node.type === 'ArrowFunctionExpression' ? '<lambda>' : '<anonymous>';
}

export function instrument(src: string): InstrumentResult {
  let ast: N;
  try {
    // preserveParens: `() => ({a: 1})` must be wrapped outside its parentheses.
    ast = parse(src, { ecmaVersion: 'latest', sourceType: 'script', locations: true, preserveParens: true }) as N;
  } catch (e) {
    const m = e as { message: string; loc?: { line: number } };
    throw new InstrumentError(`SyntaxError on line ${m.loc?.line ?? '?'}: ${m.message.replace(/\s*\(\d+:\d+\)$/, '')}`);
  }

  const edits: Edit[] = [];
  let seq = 0;
  const add = (pos: number, text: string, depth: number, close = false) => edits.push({ pos, text, close, depth, seq: seq++ });
  let nextFid = 1;

  const declare = (scope: Scope, names: string[], kind: Binding['kind'], declEnd: number) => {
    for (const name of names) scope.bindings.set(name, { name, kind, declEnd, fid: scope.fid });
  };

  /** let/const/class declared directly in a statement list (block scoping). */
  const declareBlock = (scope: Scope, body: N[]) => {
    for (const s of body) {
      if (s.type === 'VariableDeclaration' && s.kind !== 'var') {
        for (const d of s.declarations) declare(scope, patternNames(d.id), s.kind, d.end);
      } else if (s.type === 'ClassDeclaration' && s.id) declare(scope, [s.id.name], 'class', s.end);
      else if (s.type === 'FunctionDeclaration' && s.id) declare(scope, [s.id.name], 'fn', s.start);
    }
  };

  /** `var` declarations anywhere in a function body (not in nested functions). */
  const hoistVars = (scope: Scope, n: N) => {
    const walk = (x: N) => {
      if (FUNCTION_TYPES.has(x.type) || x.type === 'ClassExpression' || x.type === 'ClassDeclaration') return;
      if (x.type === 'VariableDeclaration' && x.kind === 'var') {
        for (const d of x.declarations) declare(scope, patternNames(d.id), 'var', d.end);
      }
      for (const c of children(x)) walk(c);
    };
    walk(n);
  };

  /** The snapshot closure text for a hook at `pos`. */
  const snapshot = (scope: Scope, fn: Fn, pos: number): string => {
    const parts: string[] = [];
    const seen = new Set<string>();
    for (let s: Scope | null = scope; s; s = s.parent) {
      for (const b of s.bindings.values()) {
        if (seen.has(b.name)) continue;
        seen.add(b.name);
        if (b.kind === 'fn' || b.kind === 'class') continue;
        if (b.fid === fn.id) {
          if (b.kind === 'param' || b.kind === 'catch') parts.push(b.name);
          else if (b.declEnd <= pos) parts.push(b.kind === 'var' ? b.name : `${b.name}:__t.tv(()=>${b.name})`);
        } else if (fn.refs.has(b.name)) {
          // Captured from an enclosing function or the top level (e.g. `memo` inside `dfs`):
          // it may still be in its TDZ, so read it guarded.
          parts.push(`${b.name}:__t.tv(()=>${b.name})`);
        }
      }
    }
    if (fn.usesThis) parts.push('"this":__t.tv(()=>this)'); // guarded: `this` throws before super()
    return `()=>({${parts.join(',')}})`;
  };

  const hook = (scope: Scope, fn: Fn, n: N) => `__t.L(${n.loc!.start.line})&&__t.S(${snapshot(scope, fn, n.start)});`;

  const walkStatements = (body: N[], scope: Scope, fn: Fn | null, depth: number) => {
    for (const s of body) walkStatement(s, scope, fn, depth, true);
  };

  /**
   * A loop or if body. Without braces it is wrapped so the hook can go in front. `countHead`
   * (loops with no test: `for(;;)`, for-of, for-in) also puts a hook at the start of a block
   * body, so even an empty `for (;;) {}` counts toward the budget and gets stopped.
   */
  const wrapBody = (s: N, scope: Scope, fn: Fn | null, depth: number, countHead = false, headLine?: N) => {
    if (fn && countHead && s.type === 'BlockStatement') add(s.start + 1, hook(scope, fn, headLine ?? s), depth + 1);
    if (!fn || s.type === 'BlockStatement') return walkStatement(s, scope, fn, depth, false);
    add(s.start, `{${hook(scope, fn, s)}`, depth);
    walkStatement(s, scope, fn, depth + 1, false);
    add(s.end, '}', depth, true);
  };

  const walkStatement = (s: N, scope: Scope, fn: Fn | null, depth: number, inList: boolean) => {
    // Loops with a test get their hook in the test (once per iteration, like Python's for line).
    const testHooked = (s.type === 'WhileStatement' || s.type === 'ForStatement') && !!s.test;
    if (fn && inList && !testHooked && s.type !== 'FunctionDeclaration' && s.type !== 'ClassDeclaration' && s.type !== 'EmptyStatement') {
      add(s.start, hook(scope, fn, s), depth);
    }
    switch (s.type) {
      case 'BlockStatement': {
        const inner: Scope = { parent: scope, bindings: new Map(), fid: scope.fid };
        declareBlock(inner, s.body);
        walkStatements(s.body, inner, fn, depth + 1);
        return;
      }
      case 'IfStatement':
        walkExpr(s.test, scope, fn, depth);
        wrapBody(s.consequent, scope, fn, depth);
        if (s.alternate) wrapBody(s.alternate, scope, fn, depth);
        return;
      case 'ForStatement': {
        const loop: Scope = { parent: scope, bindings: new Map(), fid: scope.fid };
        if (s.init?.type === 'VariableDeclaration' && s.init.kind !== 'var') {
          for (const d of s.init.declarations) declare(loop, patternNames(d.id), s.init.kind, d.end);
        }
        if (s.init) (s.init.type === 'VariableDeclaration' ? walkDecl(s.init, loop, fn, depth) : walkExpr(s.init, loop, fn, depth));
        if (s.test) {
          if (fn) loopTest(s.test, loop, fn, depth, s);
          else walkExpr(s.test, loop, fn, depth);
        }
        if (s.update) walkExpr(s.update, loop, fn, depth);
        wrapBody(s.body, loop, fn, depth, !s.test, s);
        return;
      }
      case 'ForInStatement':
      case 'ForOfStatement': {
        const loop: Scope = { parent: scope, bindings: new Map(), fid: scope.fid };
        if (s.left.type === 'VariableDeclaration' && s.left.kind !== 'var') {
          for (const d of s.left.declarations) declare(loop, patternNames(d.id), s.left.kind, s.left.end);
        }
        walkExpr(s.right, scope, fn, depth);
        wrapBody(s.body, loop, fn, depth, true, s);
        return;
      }
      case 'WhileStatement':
        if (fn) loopTest(s.test, scope, fn, depth, s);
        else walkExpr(s.test, scope, fn, depth);
        wrapBody(s.body, scope, fn, depth);
        return;
      case 'DoWhileStatement':
        wrapBody(s.body, scope, fn, depth);
        if (fn) loopTest(s.test, scope, fn, depth, s.test);
        else walkExpr(s.test, scope, fn, depth);
        return;
      case 'LabeledStatement':
        // Never wrap a label's body: `continue outer` needs the label on the loop itself.
        return walkStatement(s.body, scope, fn, depth, false);
      case 'SwitchStatement': {
        walkExpr(s.discriminant, scope, fn, depth);
        const inner: Scope = { parent: scope, bindings: new Map(), fid: scope.fid };
        for (const c of s.cases) declareBlock(inner, c.consequent);
        for (const c of s.cases) {
          if (c.test) walkExpr(c.test, inner, fn, depth);
          walkStatements(c.consequent, inner, fn, depth + 1);
        }
        return;
      }
      case 'TryStatement': {
        walkStatement(s.block, scope, fn, depth, false);
        if (s.handler) {
          const h = s.handler;
          const inner: Scope = { parent: scope, bindings: new Map(), fid: scope.fid };
          if (h.param) {
            declare(inner, patternNames(h.param), 'catch', h.param.end);
            // Destructured catch params can't be passed back to the runtime as-is; rethrow check uses the raw value.
            if (h.param.type === 'Identifier') add(h.body.start + 1, `__t.K(${h.param.name});`, depth + 1);
          } else {
            add(h.body.start, '(__e)', depth); // `catch {` -> `catch(__e) {`
            add(h.body.start + 1, '__t.K(__e);', depth + 1);
          }
          declareBlock(inner, h.body.body);
          walkStatements(h.body.body, inner, fn, depth + 1);
        }
        if (s.finalizer) walkStatement(s.finalizer, scope, fn, depth, false);
        return;
      }
      case 'ReturnStatement':
        if (fn) {
          const f = `__f${fn.id}`;
          if (s.argument) {
            add(s.argument.start, `__t.R(${f},(`, depth + 1);
            walkExpr(s.argument, scope, fn, depth + 2);
            add(s.argument.end, '))', depth + 1, true);
          } else {
            add(s.start + 'return'.length, ` __t.R(${f},undefined)`, depth + 1);
          }
        } else if (s.argument) walkExpr(s.argument, scope, fn, depth);
        return;
      case 'VariableDeclaration':
        return walkDecl(s, scope, fn, depth);
      case 'FunctionDeclaration':
        return walkFunction(s, null, null, scope, depth);
      case 'ClassDeclaration':
        return walkClass(s, scope, depth);
      case 'ExpressionStatement':
        return walkExpr(s.expression, scope, fn, depth, s);
      case 'ThrowStatement':
        return walkExpr(s.argument, scope, fn, depth);
      default:
        for (const c of children(s)) walkExpr(c, scope, fn, depth, s);
    }
  };

  const loopTest = (test: N, scope: Scope, fn: Fn, depth: number, lineOf: N) => {
    add(test.start, `(${hook(scope, fn, lineOf).slice(0, -1)},(`, depth);
    walkExpr(test, scope, fn, depth + 1);
    add(test.end, '))', depth, true);
  };

  const walkDecl = (d: N, scope: Scope, fn: Fn | null, depth: number) => {
    for (const dec of d.declarations) if (dec.init) walkExpr(dec.init, scope, fn, depth, dec);
  };

  const walkClass = (c: N, scope: Scope, depth: number) => {
    if (c.superClass) walkExpr(c.superClass, scope, null, depth);
    for (const m of c.body.body) {
      if (m.type === 'MethodDefinition') walkFunction(m.value, m, c, scope, depth);
      else if (m.type === 'PropertyDefinition' && m.value) walkExpr(m.value, scope, null, depth, m);
      // static blocks: not traced
    }
  };

  /** Expressions: only functions inside them need work. */
  const walkExpr = (e: N, scope: Scope, fn: Fn | null, depth: number, parent: N | null = null) => {
    if (FUNCTION_TYPES.has(e.type)) return walkFunction(e, parent, null, scope, depth);
    if (e.type === 'ClassExpression') return walkClass(e, scope, depth);
    for (const c of children(e)) {
      // Pass the parent so `x = function () {}` and `{ key: () => 1 }` get a name.
      walkExpr(c, scope, fn, depth, e);
    }
  };

  const walkFunction = (f: N, parent: N | null, grand: N | null, outer: Scope, depth: number) => {
    if (f.async || f.generator) throw new InstrumentError(`Line ${f.loc!.start.line}: async functions and generators are not supported yet.`);
    const id = nextFid++;
    const { refs, usesThis } = scanFunction(f);
    const fn: Fn = { id, refs, usesThis, arrow: f.type === 'ArrowFunctionExpression' };
    const scope: Scope = { parent: outer, bindings: new Map(), fid: id };
    for (const p of f.params) declare(scope, patternNames(p), 'param', f.start);
    if (f.type === 'FunctionExpression' && f.id) declare(scope, [f.id.name], 'fn', f.start);
    const name = JSON.stringify(fnName(f, parent, grand));
    const line = f.loc!.start.line;
    const paramSnap = snapshot(scope, fn, f.body.start);
    const v = `__f${id}`;
    const enter = `const ${v}=__t.E(${name},${line},${paramSnap});try{`;
    const leave = `}catch(__e){__t.X(${v},__e);throw __e}finally{__t.P(${v})}`;
    if (f.body.type === 'BlockStatement') {
      hoistVars(scope, f.body);
      declareBlock(scope, f.body.body);
      add(f.body.start + 1, enter, depth + 1);
      walkStatements(f.body.body, scope, fn, depth + 2);
      add(f.body.end - 1, leave, depth + 1, true);
    } else {
      // Expression-bodied arrow: x => x * 2  ->  x => {enter; hook; return R(f,(x * 2)) leave}
      add(f.body.start, `{${enter}${hook(scope, fn, f.body)}return __t.R(${v},(`, depth + 1);
      walkExpr(f.body, scope, fn, depth + 2);
      add(f.body.end, `))${leave}}`, depth + 1, true);
    }
  };

  // ---- top level: not traced, but its functions are; collect names to export ----
  const root: Scope = { parent: null, bindings: new Map(), fid: 0 };
  hoistVars(root, ast);
  declareBlock(root, ast.body);
  for (const s of ast.body) walkStatement(s, root, null, 0, true);
  const exports = [...root.bindings.values()].map((b) => b.name);

  // ---- apply edits ----
  edits.sort((a, b) => {
    if (a.pos !== b.pos) return a.pos - b.pos;
    if (a.close !== b.close) return a.close ? -1 : 1; // close what ends here before opening what starts here
    if (a.close) return b.depth - a.depth || b.seq - a.seq; // inner closes first
    return a.depth - b.depth || a.seq - b.seq; // outer opens first
  });
  let out = '';
  let at = 0;
  for (const e of edits) {
    out += src.slice(at, e.pos) + e.text;
    at = e.pos;
  }
  out += src.slice(at);
  return { code: out, exports };
}
