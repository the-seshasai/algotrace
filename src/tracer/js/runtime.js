// AlgoTrace JavaScript runtime. Evaluated inside QuickJS before the instrumented solution.
// The tracer ONLY records (see CLAUDE.md): it emits a Trace (version 3) as JSON, the same
// contract and limits as harness.py. The hooks (__t.L/S/E/R/X/P/K/tv) are called by the code
// that instrument.ts produces.
/* eslint-disable */
var __t = (function () {
  'use strict';
  var MAX_ITEMS = 200; // containers larger than this are recorded as "truncated"
  var MAX_HEAP_OBJS = 1000; // per-step cap on heap objects snapshotted
  var MAX_STR = 1000; // long strings are cut to this many characters
  var LOOP_HOT_LINE = 1000; // start hashing loop state once a line has run this often
  var LOOP_REPEAT_MIN = 100; // report a (line, state) seen at least this many times
  var LOOP_MAX_STATES = 10000; // stop hashing a line after this many distinct states
  var LOOP_CONFIRMED = 1000; // stop hashing a line once one state repeated this often
  var CALL_KEY_ARG_LEN = 60;

  var STOP = { __algotraceStop: true }; // thrown when the count budget is used up
  var NOVAL = {}; // a binding that can't be read yet (TDZ)

  // ---- object identity (like Python's id()) ----
  var ids = new WeakMap();
  var nextObjId = 1;
  function idOf(o) {
    var id = ids.get(o);
    if (id === undefined) {
      id = String(nextObjId++);
      ids.set(o, id);
    }
    return id;
  }

  var st = null; // per-run state

  function reset(rb, cb) {
    st = {
      rb: rb, cb: cb, steps: [], stack: [], nextFid: 1, total: 0, lineCounts: {}, callCounts: {},
      loopStates: {}, loopFull: {}, out: '', outPos: 0, stopped: false, tb: null,
    };
  }
  function recording() {
    return st.steps.length < st.rb;
  }

  // ---- values ----
  function typeName(o) {
    var p = Object.getPrototypeOf(o);
    var c = p && p.constructor;
    var n = c && c.name ? c.name : 'Object';
    return n === '_Node' ? 'Node' : n;
  }
  function isPlainObject(o) {
    var p = Object.getPrototypeOf(o);
    return p === null || p === Object.prototype;
  }
  function prim(v) {
    if (v === null) return { t: 'none', v: null };
    if (v === undefined) return { t: 'none', v: 'undefined' };
    var t = typeof v;
    if (t === 'boolean') return { t: 'bool', v: v };
    if (t === 'number') {
      if (Number.isInteger(v)) return { t: 'int', v: v };
      if (isFinite(v)) return { t: 'float', v: v };
      return { t: 'float', v: v !== v ? 'nan' : v > 0 ? 'inf' : '-inf' };
    }
    if (t === 'bigint') return { t: 'int', v: Number.isSafeInteger(Number(v)) ? Number(v) : String(v) };
    if (t === 'string') return { t: 'str', v: v.length <= MAX_STR ? v : v.slice(0, MAX_STR) + '…' };
    if (t === 'symbol') return { t: 'str', v: String(v) };
    if (t === 'function') return { t: 'str', v: '[function ' + (v.name || 'anonymous') + ']' };
    return null;
  }
  function size(o) {
    if (Array.isArray(o) || ArrayBuffer.isView(o)) return o.length;
    if (o instanceof Map || o instanceof Set) return o.size;
    return Object.keys(o).length;
  }

  function Heap() {
    this.objs = {};
    this.pending = [];
    this.count = 0;
  }
  Heap.prototype.enc = function (v) {
    var p = prim(v);
    if (p !== null) return p;
    var rid = idOf(v);
    if (!(rid in this.objs)) {
      this.objs[rid] = null;
      this.pending.push([rid, v]);
    }
    return { ref: rid };
  };
  Heap.prototype.finish = function () {
    while (this.pending.length) {
      var e = this.pending.pop();
      this.count++;
      this.objs[e[0]] = this.count > MAX_HEAP_OBJS ? { t: 'truncated', size: size(e[1]) } : this.expand(e[1]);
    }
    return this.objs;
  };
  Heap.prototype.expand = function (v) {
    var self = this;
    var n, out, i;
    if (Array.isArray(v) || ArrayBuffer.isView(v)) {
      n = v.length;
      if (n > MAX_ITEMS) return { t: 'truncated', size: n };
      out = [];
      for (i = 0; i < n; i++) out.push(self.enc(v[i]));
      return { t: 'list', items: out };
    }
    if (v instanceof Set) {
      if (v.size > MAX_ITEMS) return { t: 'truncated', size: v.size };
      out = [];
      v.forEach(function (x) { out.push(self.enc(x)); });
      return { t: 'set', items: out };
    }
    if (v instanceof Map) {
      if (v.size > MAX_ITEMS) return { t: 'truncated', size: v.size };
      out = [];
      v.forEach(function (x, k) { out.push([self.enc(k), self.enc(x)]); });
      return { t: 'dict', entries: out };
    }
    var keys = Object.keys(v);
    if (isPlainObject(v)) {
      if (keys.length > MAX_ITEMS) return { t: 'truncated', size: keys.length };
      out = [];
      for (i = 0; i < keys.length; i++) out.push([{ t: 'str', v: keys[i] }, self.enc(v[keys[i]])]);
      return { t: 'dict', entries: out };
    }
    var fields = {};
    for (i = 0; i < keys.length; i++) {
      var x = v[keys[i]];
      if (typeof x !== 'function') fields[keys[i]] = self.enc(x);
    }
    return { t: typeName(v), fields: fields };
  };

  function skipLocal(name, v) {
    if (v === NOVAL || typeof v === 'function') return true;
    if (name === 'this' && (v === undefined || v === globalThis)) return true;
    return false;
  }
  function encLocals(obj, h) {
    var loc = {};
    if (!obj) return loc;
    var keys = Object.keys(obj);
    for (var i = 0; i < keys.length; i++) {
      var v = obj[keys[i]];
      if (!skipLocal(keys[i], v)) loc[keys[i]] = h.enc(v);
    }
    return loc;
  }

  function shortRepr(v) {
    var p = prim(v);
    var r;
    if (p !== null) r = typeof v === 'string' ? JSON.stringify(v) : String(v);
    else if (Array.isArray(v)) {
      try { r = JSON.stringify(v); } catch (e) { r = null; }
      if (r === null || r === undefined || r.length > CALL_KEY_ARG_LEN) r = 'list#' + idOf(v) + '(len=' + v.length + ')';
    } else r = typeName(v) + '#' + idOf(v);
    return r.length <= CALL_KEY_ARG_LEN ? r : r.slice(0, CALL_KEY_ARG_LEN) + '…';
  }
  function stateRepr(v) {
    if (prim(v) !== null) return typeof v === 'string' ? JSON.stringify(v) : String(v);
    if (Array.isArray(v) || v instanceof Map || v instanceof Set) return typeName(v) + '#' + idOf(v) + '/' + size(v);
    return typeName(v) + '#' + idOf(v);
  }

  // ---- recording ----
  function newStdout() {
    if (st.out.length === st.outPos) return null;
    var chunk = st.out.slice(st.outPos);
    st.outPos = st.out.length;
    return chunk;
  }
  function record(event, frame, extra) {
    var h = new Heap();
    var frames = [];
    for (var i = 0; i < st.stack.length; i++) {
      var f = st.stack[i];
      var vals = null;
      try { vals = f.snap ? f.snap() : null; } catch (e) { vals = null; }
      frames.push({ func: f.func, line: f.line, locals: encLocals(vals, h), frameId: f.fid });
    }
    var step = { i: st.steps.length, event: event, line: frame.line, func: frame.func, depth: st.stack.length, stack: frames };
    if (event === 'return') step.returnValue = h.enc(extra);
    if (event === 'exception') step.exception = extra;
    var out = newStdout();
    if (out !== null) step.stdout = out;
    step.heap = h.finish();
    st.steps.push(step);
  }
  function loopState(line, vals) {
    var parts = [];
    var keys = Object.keys(vals || {});
    for (var i = 0; i < keys.length; i++) {
      var v = vals[keys[i]];
      if (!skipLocal(keys[i], v)) parts.push(keys[i] + '=' + stateRepr(v));
    }
    var state = parts.join(';');
    var states = st.loopStates[line] || (st.loopStates[line] = new Map());
    var c = states.get(state);
    if (c !== undefined) {
      states.set(state, c + 1);
      if (c + 1 >= LOOP_CONFIRMED) st.loopFull[line] = true;
    } else if (states.size >= LOOP_MAX_STATES) st.loopFull[line] = true;
    else states.set(state, 1);
  }
  function errText(e) {
    if (e && typeof e === 'object' && 'message' in e) return (e.name || 'Error') + ': ' + e.message;
    return 'Uncaught ' + String(e);
  }

  // ---- hooks (called by instrumented code) ----
  function L(line) {
    var f = st.stack[st.stack.length - 1];
    if (!f) return false;
    f.line = line;
    st.total++;
    var c = (st.lineCounts[line] || 0) + 1;
    st.lineCounts[line] = c;
    if (st.total > st.cb) {
      st.stopped = true;
      throw STOP;
    }
    f.hash = c >= LOOP_HOT_LINE && !st.loopFull[line];
    return f.hash || recording();
  }
  function S(snap) {
    var f = st.stack[st.stack.length - 1];
    f.snap = snap;
    if (f.hash) {
      f.hash = false;
      loopState(f.line, snap());
    }
    if (recording()) record('line', f);
    return true;
  }
  function E(name, line, snap) {
    var f = { func: name, line: line, snap: snap, fid: st.nextFid++, returned: false, threw: false, hash: false };
    st.stack.push(f);
    var vals = snap();
    var parts = [];
    var keys = Object.keys(vals);
    for (var i = 0; i < keys.length; i++) if (keys[i] !== 'this' && !skipLocal(keys[i], vals[keys[i]])) parts.push(shortRepr(vals[keys[i]]));
    var key = name + '(' + parts.join(', ') + ')';
    st.callCounts[key] = (st.callCounts[key] || 0) + 1;
    if (recording()) record('call', f);
    return f;
  }
  function R(f, value) {
    if (!st.stopped && recording()) record('return', f, value);
    f.returned = true;
    return value;
  }
  function X(f, e) {
    if (e === STOP || f.threw) return;
    f.threw = true;
    if (!st.tb) st.tb = { error: e, frames: [] };
    if (st.tb.error === e) st.tb.frames.push({ line: f.line, func: f.func });
    if (recording()) record('exception', f, errText(e));
  }
  function P(f) {
    if (!f.returned && !f.threw && !st.stopped && recording()) record('return', f, undefined);
    if (st.stack[st.stack.length - 1] === f) st.stack.pop();
  }
  function K(e) {
    if (e === STOP) throw e;
  }
  function tv(fn) {
    try {
      return fn();
    } catch (e) {
      return NOVAL;
    }
  }

  // ---- LeetCode helpers, console ----
  var exportsMap = {};
  function exp(m) {
    exportsMap = m;
  }
  function inspect(v, depth) {
    if (typeof v === 'string') return depth ? JSON.stringify(v) : v;
    var p = prim(v);
    if (p !== null) return String(v);
    if ((depth || 0) > 3) return '[…]';
    if (Array.isArray(v)) return '[ ' + v.map(function (x) { return inspect(x, (depth || 0) + 1); }).join(', ') + ' ]';
    if (v instanceof Map) return 'Map(' + v.size + ')';
    if (v instanceof Set) return 'Set(' + v.size + ')';
    try { return JSON.stringify(v); } catch (e) { return typeName(v); }
  }
  function print() {
    var parts = [];
    for (var i = 0; i < arguments.length; i++) parts.push(inspect(arguments[i], 0));
    if (st) st.out += parts.join(' ') + '\n';
  }

  function build(t, v, cyclePos) {
    if (t.kind === 'prim') return t.name === 'double' && v !== null ? Number(v) : v;
    if (t.kind === 'array') return v.map(function (x) { return build(t.of, x); });
    if (t.kind === 'ListNode') {
      var nodes = v.map(function (x) { return new ListNode(x); });
      for (var i = 0; i + 1 < nodes.length; i++) nodes[i].next = nodes[i + 1];
      if (cyclePos !== undefined && cyclePos !== null && cyclePos >= 0 && cyclePos < nodes.length) nodes[nodes.length - 1].next = nodes[cyclePos];
      return nodes.length ? nodes[0] : null;
    }
    if (t.kind === 'TreeNode') {
      if (!v.length || v[0] === null) return null;
      var root = new TreeNode(v[0]);
      var queue = [root];
      var qi = 0, k = 1;
      while (qi < queue.length && k < v.length) {
        var node = queue[qi++];
        if (k < v.length && v[k] !== null) { node.left = new TreeNode(v[k]); queue.push(node.left); }
        k++;
        if (k < v.length && v[k] !== null) { node.right = new TreeNode(v[k]); queue.push(node.right); }
        k++;
      }
      return root;
    }
    throw new Error('unsupported type kind: ' + t.kind);
  }
  function buildArgs(specs) {
    return specs.map(function (a) { return build(a.type, JSON.parse(a.raw), a.cyclePos); });
  }

  /** Copy a design op's result right away (LeetCode serialises it before the next call). */
  function snapshotValue(v, seen) {
    if (v === null || typeof v !== 'object') return v;
    seen = seen || new Map();
    if (seen.has(v)) return seen.get(v);
    var c;
    if (Array.isArray(v)) {
      c = [];
      seen.set(v, c);
      for (var i = 0; i < v.length; i++) c.push(snapshotValue(v[i], seen));
      return c;
    }
    if (v instanceof Map) {
      c = new Map();
      seen.set(v, c);
      v.forEach(function (x, k) { c.set(k, snapshotValue(x, seen)); });
      return c;
    }
    if (v instanceof Set) {
      c = new Set();
      seen.set(v, c);
      v.forEach(function (x) { c.add(snapshotValue(x, seen)); });
      return c;
    }
    c = Object.create(Object.getPrototypeOf(v));
    seen.set(v, c);
    Object.keys(v).forEach(function (k) { c[k] = snapshotValue(v[k], seen); });
    return c;
  }

  function hint(msg) {
    var m = /'?([\w$]+)'? is not defined/.exec(msg);
    if (m && /PriorityQueue|^Queue$|^Deque$|^_$/.test(m[1])) {
      return msg + ' (LeetCode preloads some libraries, e.g. @datastructures-js/priority-queue and lodash; AlgoTrace does not provide them yet)';
    }
    return msg;
  }
  function traceback(e) {
    var lines = ['Traceback (your code):'];
    var fr = st.tb && st.tb.error === e ? st.tb.frames.slice().reverse() : [];
    for (var i = 0; i < fr.length; i++) lines.push('  line ' + fr[i].line + ', in ' + fr[i].func);
    lines.push(hint(errText(e)));
    return lines.join('\n');
  }

  function newTrace() {
    return { version: 3, language: 'javascript', status: 'ok', steps: [], totalLineEvents: 0, lineCounts: {}, callCounts: {} };
  }
  function finish(trace) {
    trace.steps = st.steps;
    trace.totalLineEvents = st.total;
    trace.lineCounts = st.lineCounts;
    trace.callCounts = st.callCounts;
    var reps = [];
    Object.keys(st.loopStates).forEach(function (ln) {
      st.loopStates[ln].forEach(function (count, s) {
        if (count >= LOOP_REPEAT_MIN) reps.push({ line: Number(ln), state: s, count: count });
      });
    });
    reps.sort(function (a, b) { return b.count - a.count || a.line - b.line; });
    if (reps.length) trace.loopStateRepeats = reps.slice(0, 20);
    return JSON.stringify(trace);
  }
  function fail(trace, e) {
    if (e === STOP) {
      trace.status = 'step_limit';
      trace.error = 'Stopped after ' + st.cb + ' line events (count budget).';
    } else {
      trace.status = 'exception';
      trace.error = traceback(e);
    }
  }

  /** Normal problems: call the exported function with the built arguments. */
  function run(jobJson) {
    var job = JSON.parse(jobJson);
    var trace = newTrace();
    reset(job.recordBudget, job.countBudget);
    try {
      var fn = exportsMap[job.methodName];
      if (typeof fn !== 'function') throw new ReferenceError('No function `' + job.methodName + '` found in your code.');
      var args = buildArgs(job.args);
      if (args.length < fn.length) {
        throw new TypeError('`' + job.methodName + '` takes ' + fn.length + ' argument(s) but the input has ' + args.length + ' line(s). This problem may use a custom input format.');
      }
      var result = fn.apply(undefined, args);
      var rh = new Heap();
      trace.result = rh.enc(result);
      trace.resultHeap = rh.finish();
    } catch (e) {
      fail(trace, e);
    }
    return finish(trace);
  }

  /** Design problems: build the class, then call each op in order (op 0 = constructor). */
  function runDesign(jobJson) {
    var job = JSON.parse(jobJson);
    var d = job.design;
    var trace = newTrace();
    reset(job.recordBudget, job.countBudget);
    var rh = new Heap();
    var ops = [];
    var results = [];
    var current = null;
    function close(op) {
      var last = st.steps.length - 1;
      if (last < op.firstStep) op.firstStep = null;
      else op.lastStep = last;
    }
    function call(name, invoke, specs) {
      var args = buildArgs(specs);
      current = { name: name, args: args.map(function (a) { return rh.enc(snapshotValue(a)); }), firstStep: st.steps.length, lastStep: null, result: { t: 'none', v: null } };
      ops.push(current);
      try {
        return invoke(args);
      } finally {
        close(current);
      }
    }
    try {
      var Cls = exportsMap[d.classname];
      if (typeof Cls !== 'function') throw new ReferenceError('No class `' + d.classname + '` found in your code.');
      var obj = call(d.classname, function (a) { return Reflect.construct(Cls, a); }, d.ctor);
      results.push(null);
      for (var i = 0; i < d.ops.length; i++) {
        var op = d.ops[i];
        if (typeof obj[op.name] !== 'function') throw new TypeError(d.classname + ' has no method `' + op.name + '`.');
        var res = snapshotValue(call(op.name, function (a) { return obj[op.name].apply(obj, a); }, op.args));
        if (res === undefined) res = null; // void -> null, as LeetCode prints it
        current.result = rh.enc(res);
        results.push(res);
      }
    } catch (e) {
      fail(trace, e);
      if (current && results.length < ops.length) current.error = e === STOP ? 'stopped: line budget used up during this operation' : errText(e);
    }
    trace.result = rh.enc(results);
    trace.resultHeap = rh.finish();
    trace.ops = ops;
    return finish(trace);
  }

  return { L: L, S: S, E: E, R: R, X: X, P: P, K: K, tv: tv, exp: exp, print: print, run: run, runDesign: runDesign };
})();

// LeetCode's JavaScript helper definitions. Set as plain (configurable) global properties, not
// declarations, so a solution that declares its own `class ListNode` doesn't hit a
// "redeclaration" error.
globalThis.ListNode = function ListNode(val, next) {
  this.val = val === undefined ? 0 : val;
  this.next = next === undefined ? null : next;
};
globalThis.TreeNode = function TreeNode(val, left, right) {
  this.val = val === undefined ? 0 : val;
  this.left = left === undefined ? null : left;
  this.right = right === undefined ? null : right;
};
globalThis._Node = function _Node(val, neighbors) {
  this.val = val === undefined ? 0 : val;
  this.neighbors = neighbors === undefined ? [] : neighbors;
};
globalThis.console = { log: __t.print, info: __t.print, warn: __t.print, error: __t.print, debug: __t.print };
