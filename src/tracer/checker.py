"""
Invariant checker: evaluates Python expressions against the *recorded* snapshots of the
last trace. Analysis only — the tracer is not involved; each step's locals are rebuilt
from the snapshot (copies, with aliasing between objects kept).

Entry point: check(exprs_json) -> JSON string
  exprs_json: ["l <= r", "len(stack) <= len(s)"]
"""

import collections
import json

_TRACE_GETTER = None  # set by the worker: returns harness.LAST_TRACE


class _Unknown(Exception):
    """A value was truncated in the snapshot, so it can't be rebuilt."""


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


class _Obj:
    """Stand-in for other objects (e.g. self): attributes only, no methods."""

    def __init__(self, type_name):
        self.__type__ = type_name

    def __repr__(self):
        return "<%s>" % self.__type__


_CLASSES = {"ListNode": ListNode, "TreeNode": TreeNode, "Node": Node}


def _build(value, heap, memo):
    if "ref" not in value:
        t = value.get("t")
        v = value.get("v")
        if t == "none":
            return None
        if t == "float" and isinstance(v, str):
            return float(v)
        return v
    ref = value["ref"]
    if ref in memo:
        return memo[ref]
    o = heap.get(ref)
    if o is None or o.get("t") == "truncated":
        raise _Unknown()
    t = o["t"]
    if "items" in o:
        if t == "list":
            out = []
            memo[ref] = out
            out.extend(_build(x, heap, memo) for x in o["items"])
            return out
        if t == "deque":
            out = collections.deque()
            memo[ref] = out
            out.extend(_build(x, heap, memo) for x in o["items"])
            return out
        items = [_build(x, heap, memo) for x in o["items"]]
        out = tuple(items) if t == "tuple" else set(items)
        memo[ref] = out
        return out
    if "entries" in o:
        out = {}
        memo[ref] = out
        for k, v in o["entries"]:
            out[_build(k, heap, memo)] = _build(v, heap, memo)
        return out
    cls = _CLASSES.get(t)
    obj = cls.__new__(cls) if cls else _Obj(t)
    memo[ref] = obj
    for k, v in o.get("fields", {}).items():
        setattr(obj, k, _build(v, heap, memo))
    return obj


def _env(step):
    """Locals of the innermost frame, rebuilt. Truncated ones are left out (unknown)."""
    frame = step["stack"][-1]
    heap = step["heap"]
    memo = {}
    env = {}
    unknown = set()
    for name, value in frame["locals"].items():
        try:
            env[name] = _build(value, heap, memo)
        except _Unknown:
            unknown.add(name)
    return env, unknown


def check(exprs_json):
    trace = _TRACE_GETTER() if _TRACE_GETTER else None
    if not trace:
        return json.dumps({"error": "No trace to check yet. Trace first."})
    exprs = json.loads(exprs_json)
    results = []
    compiled = []
    for e in exprs:
        r = {"expr": e, "applicable": 0, "unknown": 0, "firstFalse": None, "firstError": None, "compileError": None}
        try:
            code = compile(e, "<invariant>", "eval")
            compiled.append((r, code, set(code.co_names)))
        except SyntaxError as err:
            r["compileError"] = "SyntaxError: %s" % err.msg
        results.append(r)

    base = {"__builtins__": __builtins__, "ListNode": ListNode, "TreeNode": TreeNode, "Node": Node,
            "collections": collections, "deque": collections.deque}
    pending = [c for c in compiled]
    for step in trace["steps"]:
        if not pending:
            break
        if step["event"] != "line" or not step["stack"]:
            continue
        env, unknown = _env(step)
        still = []
        for r, code, names in pending:
            if names & unknown:
                r["unknown"] += 1
                still.append((r, code, names))
                continue
            try:
                ok = eval(code, dict(base), dict(env))
            except NameError:
                still.append((r, code, names))  # not defined here yet: doesn't apply
                continue
            except Exception as err:
                r["firstError"] = {"step": step["i"], "line": step["line"], "msg": "%s: %s" % (type(err).__name__, err)}
                continue  # stop checking this one
            r["applicable"] += 1
            if not ok:
                r["firstFalse"] = {"step": step["i"], "line": step["line"]}
                continue
            still.append((r, code, names))
        pending = still
    return json.dumps({"results": results, "steps": len(trace["steps"])})
