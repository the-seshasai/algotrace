"""
AlgoTrace: Python tracer harness.

The tracer ONLY records (see CLAUDE.md). It emits a Trace (version 2) as a JSON string.
Entry point: run(code, method, args_json, record_budget, count_budget) -> str

Runs in Pyodide (in a Web Worker) and also under plain CPython for tests.
"""

import io
import json
import math
import sys
import traceback

SOLUTION_FILE = "<solution>"
MAX_ITEMS = 200            # containers larger than this are recorded as "truncated"
MAX_HEAP_OBJS = 1000       # per-step cap on heap objects snapshotted
MAX_STR = 1000             # long strings are cut to this many characters
LOOP_HOT_LINE = 1000       # start hashing loop state once a line has run this often
LOOP_REPEAT_MIN = 100      # report a (line, state) seen at least this many times
LOOP_MAX_STATES = 10000    # stop hashing a line after this many distinct states
LOOP_CONFIRMED = 1000      # stop hashing a line once one state repeated this often (it's stuck;
                           # hashing every run made infinite loops ~10x slower to trace)
CALL_KEY_ARG_LEN = 60

PRELUDE = '''
from typing import *
import collections
from collections import *
import heapq
from heapq import *
import math
from math import inf
import bisect
from bisect import *
import functools
from functools import *
import itertools
from itertools import *
import string
import re
import operator

class ListNode:
    def __init__(self, val=0, next=None):
        self.val = val
        self.next = next

class TreeNode:
    def __init__(self, val=0, left=None, right=None):
        self.val = val
        self.left = left
        self.right = right

class Node:
    def __init__(self, val=0, neighbors=None):
        self.val = val
        self.neighbors = neighbors if neighbors is not None else []
'''


class _StepLimit(BaseException):
    """Raised from the trace function when countBudget is exhausted.
    BaseException so `except Exception` in user code doesn't swallow it."""


# ---------------------------------------------------------------------------
# Building LeetCode arguments from {name, type, raw}
# ---------------------------------------------------------------------------

def _check_arity(fn, n):
    """Clear error instead of a TypeError when the input lines don't match the method."""
    import inspect
    try:
        params = list(inspect.signature(fn).parameters.values())
    except (TypeError, ValueError):
        return
    if any(p.kind in (p.VAR_POSITIONAL, p.VAR_KEYWORD) for p in params):
        return
    required = sum(1 for p in params if p.default is p.empty)
    if not (required <= n <= len(params)):
        raise LookupError(
            "`%s` takes %d argument(s) but the input has %d line(s). "
            "This problem may use a custom input format." % (fn.__name__, len(params), n)
        )


def _build(t, v, ns, cycle_pos=None):
    kind = t["kind"]
    if kind == "prim":
        if t["name"] == "double" and v is not None:
            return float(v)
        return v
    if kind == "array":
        return [_build(t["of"], x, ns) for x in v]
    if kind == "ListNode":
        ListNode = ns["ListNode"]
        nodes = [ListNode(x) for x in v]
        for a, b in zip(nodes, nodes[1:]):
            a.next = b
        if cycle_pos is not None and 0 <= cycle_pos < len(nodes):
            nodes[-1].next = nodes[cycle_pos]
        return nodes[0] if nodes else None
    if kind == "TreeNode":
        TreeNode = ns["TreeNode"]
        if not v or v[0] is None:
            return None
        root = TreeNode(v[0])
        queue = [root]
        qi, i = 0, 1
        while qi < len(queue) and i < len(v):
            node = queue[qi]
            qi += 1
            if i < len(v) and v[i] is not None:
                node.left = TreeNode(v[i])
                queue.append(node.left)
            i += 1
            if i < len(v) and v[i] is not None:
                node.right = TreeNode(v[i])
                queue.append(node.right)
            i += 1
        return root
    raise ValueError("unsupported type kind: %r" % kind)


# ---------------------------------------------------------------------------
# Value / heap serialization
# ---------------------------------------------------------------------------

def _skip_local(v):
    """Functions, classes, methods, lru_cache wrappers and modules are noise in locals."""
    return callable(v) or isinstance(v, type(sys))


def _prim(v):
    """Return a primitive Value dict, or None if v is not primitive."""
    if v is None:
        return {"t": "none", "v": None}
    if isinstance(v, bool):
        return {"t": "bool", "v": v}
    if isinstance(v, int):
        return {"t": "int", "v": v}
    if isinstance(v, float):
        if math.isfinite(v):
            return {"t": "float", "v": v}
        # JSON has no Infinity/NaN; encode as strings the UI can show as-is.
        return {"t": "float", "v": "nan" if v != v else ("inf" if v > 0 else "-inf")}
    if isinstance(v, str):
        return {"t": "str", "v": v if len(v) <= MAX_STR else v[:MAX_STR] + "…"}
    return None


class _Heap:
    """Collects heap objects reachable from a set of root values."""

    def __init__(self):
        self.objs = {}
        self.pending = []

    def enc(self, v):
        p = _prim(v)
        if p is not None:
            return p
        rid = str(id(v))
        if rid not in self.objs:
            self.objs[rid] = None  # placeholder until expanded
            self.pending.append((rid, v))
        return {"ref": rid}

    def finish(self):
        while self.pending:
            rid, v = self.pending.pop()
            if len(self.objs) > MAX_HEAP_OBJS:
                self.objs[rid] = {"t": "truncated", "size": _size(v)}
                continue
            self.objs[rid] = self._expand(v)
        return self.objs

    def _expand(self, v):
        if isinstance(v, (list, tuple, set, frozenset)) or type(v).__name__ == "deque":
            n = len(v)
            if n > MAX_ITEMS:
                return {"t": "truncated", "size": n}
            t = (
                "tuple" if isinstance(v, tuple)
                else "set" if isinstance(v, (set, frozenset))
                else "deque" if type(v).__name__ == "deque"
                else "list"
            )
            items = v
            if t == "set":
                try:
                    items = sorted(v)
                except TypeError:
                    items = list(v)
            return {"t": t, "items": [self.enc(x) for x in items]}
        if isinstance(v, dict):
            n = len(v)
            if n > MAX_ITEMS:
                return {"t": "truncated", "size": n}
            return {"t": "dict", "entries": [[self.enc(k), self.enc(x)] for k, x in v.items()]}
        fields = {}
        d = getattr(v, "__dict__", None)
        if isinstance(d, dict):
            for k, x in d.items():
                if not _skip_local(x):
                    fields[k] = self.enc(x)
        else:
            for k in getattr(type(v), "__slots__", ()):
                if hasattr(v, k):
                    fields[k] = self.enc(getattr(v, k))
        return {"t": type(v).__name__, "fields": fields}


def _size(v):
    try:
        return len(v)
    except Exception:
        return 0


def _short_repr(v):
    p = _prim(v)
    if p is not None:
        r = repr(v)
    elif isinstance(v, (list, tuple, set, frozenset, dict)):
        r = repr(v)
        if len(r) > CALL_KEY_ARG_LEN:
            r = "%s#%x(len=%d)" % (type(v).__name__, id(v), len(v))
    else:
        r = "%s#%x" % (type(v).__name__, id(v))
    return r if len(r) <= CALL_KEY_ARG_LEN else r[:CALL_KEY_ARG_LEN] + "…"


def _state_repr(v):
    """Cheap fingerprint for loop-state hashing (containers by identity + length)."""
    if _prim(v) is not None:
        return repr(v)
    if isinstance(v, (list, tuple, set, frozenset, dict)):
        return "%s#%x/%d" % (type(v).__name__, id(v), len(v))
    return "%s#%x" % (type(v).__name__, id(v))


# ---------------------------------------------------------------------------
# Tracer
# ---------------------------------------------------------------------------

class _Tracer:
    def __init__(self, record_budget, count_budget, out):
        self.record_budget = record_budget
        self.count_budget = count_budget
        self.out = out
        self.out_pos = 0
        self.steps = []
        self.stack = []          # [(frame, frameId)]
        self.next_frame_id = 1
        self.total_line_events = 0
        self.line_counts = {}
        self.call_counts = {}
        self.loop_states = {}    # line -> {state: count}
        self.loop_full = set()   # lines no longer hashed (too many states, or confirmed stuck)

    # -- sys.settrace entry ---------------------------------------------------
    def global_trace(self, frame, event, arg):
        if event != "call" or frame.f_code.co_filename != SOLUTION_FILE:
            return None
        fid = self.next_frame_id
        self.next_frame_id += 1
        self.stack.append((frame, fid))
        self._count_call(frame)
        self._record("call", frame)
        return self.local_trace

    def local_trace(self, frame, event, arg):
        if event == "line":
            self.total_line_events += 1
            ln = frame.f_lineno
            c = self.line_counts.get(ln, 0) + 1
            self.line_counts[ln] = c
            if c >= LOOP_HOT_LINE and ln not in self.loop_full:
                self._loop_state(frame, ln)
            if self.total_line_events > self.count_budget:
                raise _StepLimit()
            self._record("line", frame)
        elif event == "return":
            self._record("return", frame, return_value=arg)
            if self.stack and self.stack[-1][0] is frame:
                self.stack.pop()
        elif event == "exception":
            exc_type, exc_val = arg[0], arg[1]
            if exc_type is not _StepLimit:
                self._record("exception", frame, exception="%s: %s" % (exc_type.__name__, exc_val))
        return self.local_trace

    # -- counting ---------------------------------------------------------------
    def _count_call(self, frame):
        code = frame.f_code
        names = code.co_varnames[: code.co_argcount + code.co_kwonlyargcount]
        loc = frame.f_locals
        parts = [_short_repr(loc[n]) for n in names if n != "self" and n in loc]
        key = "%s(%s)" % (code.co_name, ", ".join(parts))
        self.call_counts[key] = self.call_counts.get(key, 0) + 1

    def _loop_state(self, frame, ln):
        loc = frame.f_locals
        state = ";".join(
            "%s=%s" % (k, _state_repr(v)) for k, v in loc.items() if not _skip_local(v)
        )
        states = self.loop_states.setdefault(ln, {})
        if state in states:
            states[state] += 1
            if states[state] >= LOOP_CONFIRMED:
                self.loop_full.add(ln)
        elif len(states) >= LOOP_MAX_STATES:
            self.loop_full.add(ln)
        else:
            states[state] = 1

    # -- recording --------------------------------------------------------------
    def _new_stdout(self):
        s = self.out.getvalue()
        if len(s) == self.out_pos:
            return None
        chunk = s[self.out_pos:]
        self.out_pos = len(s)
        return chunk

    def _record(self, event, frame, return_value=None, exception=None):
        if len(self.steps) >= self.record_budget:
            return
        heap = _Heap()
        frames = []
        for f, fid in self.stack:
            loc = {}
            for k, v in f.f_locals.items():
                if not _skip_local(v):
                    loc[k] = heap.enc(v)
            frames.append({"func": f.f_code.co_name, "line": f.f_lineno, "locals": loc, "frameId": fid})
        step = {
            "i": len(self.steps),
            "event": event,
            "line": frame.f_lineno,
            "func": frame.f_code.co_name,
            "depth": len(self.stack),
            "stack": frames,
        }
        if event == "return":
            step["returnValue"] = heap.enc(return_value)
        if exception is not None:
            step["exception"] = exception
        out = self._new_stdout()
        if out is not None:
            step["stdout"] = out
        step["heap"] = heap.finish()
        self.steps.append(step)

    def loop_repeats(self):
        res = []
        for ln, states in self.loop_states.items():
            for state, count in states.items():
                if count >= LOOP_REPEAT_MIN:
                    res.append({"line": ln, "state": state, "count": count})
        res.sort(key=lambda r: -r["count"])
        return res[:20]


def _solution_traceback(exc):
    """Format a traceback keeping only frames from the user's code."""
    tb = traceback.extract_tb(exc.__traceback__)
    lines = ["Traceback (your code):"]
    for fr in tb:
        if fr.filename == SOLUTION_FILE:
            lines.append('  line %d, in %s' % (fr.lineno, fr.name))
    lines.append("%s: %s" % (type(exc).__name__, exc))
    return "\n".join(lines)


LAST_TRACE = None  # the most recent trace (a dict), read by checker.py; nothing else


def _new_trace():
    return {
        "version": 3,
        "language": "python",
        "status": "ok",
        "steps": [],
        "totalLineEvents": 0,
        "lineCounts": {},
        "callCounts": {},
    }


def _finish(trace, tracer):
    trace["steps"] = tracer.steps
    trace["totalLineEvents"] = tracer.total_line_events
    trace["lineCounts"] = {str(k): v for k, v in tracer.line_counts.items()}
    trace["callCounts"] = tracer.call_counts
    repeats = tracer.loop_repeats()
    if repeats:
        trace["loopStateRepeats"] = repeats
    global LAST_TRACE
    LAST_TRACE = trace
    return json.dumps(trace, allow_nan=False)


def run(code, method, args_json, record_budget=50000, count_budget=5000000):
    trace = _new_trace()
    ns = {"__name__": "__solution__"}
    exec(compile(PRELUDE, "<prelude>", "exec"), ns)

    try:
        compiled = compile(code, SOLUTION_FILE, "exec")
    except SyntaxError as e:
        trace["status"] = "exception"
        trace["error"] = "SyntaxError on line %s: %s" % (e.lineno, e.msg)
        return json.dumps(trace)

    out = io.StringIO()
    old_stdout = sys.stdout
    sys.stdout = out
    tracer = _Tracer(int(record_budget), int(count_budget), out)
    try:
        exec(compiled, ns)  # defines Solution; not traced
        sol_cls = ns.get("Solution")
        if sol_cls is None:
            raise LookupError("No `class Solution` found in your code.")
        fn = getattr(sol_cls(), method, None)
        if fn is None:
            raise LookupError("Solution has no method `%s`." % method)
        specs = json.loads(args_json)
        args = [_build(a["type"], json.loads(a["raw"]), ns, a.get("cyclePos")) for a in specs]
        _check_arity(fn, len(args))

        sys.settrace(tracer.global_trace)
        try:
            result = fn(*args)
        finally:
            sys.settrace(None)

        rh = _Heap()
        trace["result"] = rh.enc(result)
        trace["resultHeap"] = rh.finish()
    except _StepLimit:
        trace["status"] = "step_limit"
        trace["error"] = "Stopped after %d line events (count budget)." % tracer.count_budget
    except Exception as e:  # user exceptions and harness lookup errors
        trace["status"] = "exception"
        trace["error"] = _solution_traceback(e)
    finally:
        sys.settrace(None)
        sys.stdout = old_stdout

    return _finish(trace, tracer)


def _snapshot(v):
    """Copy an op's result right away (LeetCode serialises it before the next call)."""
    try:
        import copy
        return copy.deepcopy(v)
    except Exception:
        return v


def run_design(code, design_json, record_budget=50000, count_budget=5000000):
    """Design problems: build the class, then call each op in order, all under one trace.

    design_json: {"classname", "ctor": [ArgSpec], "ops": [{"name", "args": [ArgSpec]}]}
    Adds trace["ops"] (op 0 = constructor); trace["result"] is the list of op results.
    """
    trace = _new_trace()
    ns = {"__name__": "__solution__"}
    exec(compile(PRELUDE, "<prelude>", "exec"), ns)
    try:
        compiled = compile(code, SOLUTION_FILE, "exec")
    except SyntaxError as e:
        trace["status"] = "exception"
        trace["error"] = "SyntaxError on line %s: %s" % (e.lineno, e.msg)
        return json.dumps(trace)

    spec = json.loads(design_json)
    out = io.StringIO()
    old_stdout = sys.stdout
    sys.stdout = out
    tracer = _Tracer(int(record_budget), int(count_budget), out)
    rh = _Heap()
    ops = []
    results = []
    current = None  # the op record being run

    def call(name, fn, arg_specs):
        nonlocal current
        args = [_build(a["type"], json.loads(a["raw"]), ns, a.get("cyclePos")) for a in arg_specs]
        _check_arity(fn, len(args))
        shown = [rh.enc(_snapshot(a)) for a in args]
        current = {"name": name, "args": shown, "firstStep": len(tracer.steps), "lastStep": None, "result": {"t": "none", "v": None}}
        ops.append(current)
        sys.settrace(tracer.global_trace)
        try:
            res = fn(*args)
        finally:
            sys.settrace(None)
            _close(current)
        return res

    def _close(op):
        last = len(tracer.steps) - 1
        if last < op["firstStep"]:
            op["firstStep"] = None  # nothing recorded (budget used up)
        else:
            op["lastStep"] = last

    try:
        exec(compiled, ns)  # defines the class; not traced
        cls = ns.get(spec["classname"])
        if not isinstance(cls, type):
            raise LookupError("No `class %s` found in your code." % spec["classname"])
        obj = call(spec["classname"], cls, spec["ctor"])
        results.append(None)
        for op in spec["ops"]:
            fn = getattr(obj, op["name"], None)
            if fn is None:
                raise LookupError("%s has no method `%s`." % (spec["classname"], op["name"]))
            res = _snapshot(call(op["name"], fn, op["args"]))
            current["result"] = rh.enc(res)
            results.append(res)
    except _StepLimit:
        trace["status"] = "step_limit"
        trace["error"] = "Stopped after %d line events (count budget)." % tracer.count_budget
        if current is not None:
            current["error"] = "stopped: line budget used up during this operation"
    except Exception as e:
        trace["status"] = "exception"
        trace["error"] = _solution_traceback(e)
        if current is not None and current is (ops[-1] if ops else None) and len(results) < len(ops):
            current["error"] = "%s: %s" % (type(e).__name__, e)
    finally:
        sys.settrace(None)
        sys.stdout = old_stdout

    trace["result"] = rh.enc(results)
    trace["resultHeap"] = rh.finish()
    trace["ops"] = ops
    return _finish(trace, tracer)
