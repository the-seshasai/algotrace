# AlgoTrace — visual debugger for LeetCode (browser extension)

## What this is
A Chrome extension (Manifest V3) that adds a side panel to leetcode.com. It reads the
user's code and test input, runs the code in the browser with a line-by-line tracer,
and shows how variables and data structures change, step by step. It also explains
failures:
- Wrong Answer: step through the failing input, code beside the state, to see where it diverges
- Time Limit Exceeded: which line/loop/recursion is hot, and why (infinite loop,
  repeated subproblems, too-slow complexity)
- Failed Submit: auto-capture the failing test case and trace it

Language support: Python (Pyodide), JavaScript and TypeScript (QuickJS), C++ and C (Clang
compiled to wasm), all in the browser. Java later.
Java/C++ later via an optional backend using the SAME trace format.

## Tech stack
- WXT (Vite-based extension framework) + TypeScript (strict)
- React for the side panel UI; plain SVG for arrays/lists/trees; Cytoscape.js only for graphs
- Pyodide bundled locally (npm `pyodide`, files copied into the extension). MV3 bans
  remote code, so NEVER load Pyodide from a CDN.
- Manifest CSP must include: `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'`
- Tracer runs in a Web Worker so the UI never freezes; infinite loops are stopped by
  the step budget, with `worker.terminate()` as the hard kill
- Tests: Vitest for TS; Python harness tested with fixture inputs

## Architecture
```
LeetCode tab
 ├─ content script (isolated world): message relay only
 └─ page bridge (injected into MAIN world):
     • reads code: monaco.editor.getModels()[0].getValue()
     • reads language from the editor/lang selector
     • wraps window.fetch to observe Run/Submit "check" responses
       (status, failing input, code_output, expected_output, TLE/WA/RE)
     • reads problem metadata via LeetCode GraphQL (questionData: metaData,
       exampleTestcaseList, codeSnippets, content)
     → posts everything to the side panel via runtime messages

Side panel (React)
 ├─ Controller: holds problem, code, inputs, last trace, analysis
 ├─ Input builder: LeetCode strings → typed values using metaData param types
 │    "[1,2,null,3]" → TreeNode, "[1,2,3]" → ListNode, "[[1,2],[2,3]]" → list
 ├─ Tracer client: sends {language, code, methodName, args, budget} to worker
 ├─ Analyzer: pure functions over the Trace (WA divergence, TLE causes, hot lines)
 └─ Visualizer: step slider, play/pause, code view with current line, variables,
      call stack, structure renderers, recursion tree, heat map

Tracer worker (one per language)
 ├─ python: Pyodide + harness.py using sys.settrace → emits Trace JSON
 ├─ javascript: QuickJS (wasm) + instrument.ts hooks + runtime.js → same Trace JSON
 └─ cpp: tree-sitter instrumenter + in-browser Clang → WASI wasm + algotrace.hpp → same Trace
```

**Golden rule: the tracer only records. Everything else (visuals, WA, TLE) is pure
functions reading the Trace.** Never put analysis logic inside the tracer, and never
put tracing logic inside UI components.

## Trace format (the contract — change it only deliberately, and bump `version`)
```ts
type Value =
  | { t: "int" | "float" | "str" | "bool" | "none"; v: any }
  | { ref: string };                         // pointer to a heap object

type HeapObj =
  | { t: "list" | "tuple" | "set" | "deque"; items: Value[] }   // deque: front = items[0]
  | { t: "dict"; entries: [Value, Value][] }
  | { t: "ListNode" | "TreeNode" | "Node" | string; fields: Record<string, Value> }
  | { t: "truncated"; size: number };       // big containers are cut off

interface Frame { func: string; line: number; locals: Record<string, Value>; frameId: number }

interface Step {
  i: number;
  event: "call" | "line" | "return" | "exception";
  line: number;
  func: string;
  depth: number;
  stack: Frame[];                 // innermost last
  heap: Record<string, HeapObj>;  // only objects reachable from stack locals
  returnValue?: Value;
  exception?: string;
  stdout?: string;                // new output produced since the previous step
}

interface DesignOpRecord {       // one call of a design problem (op 0 = constructor)
  name: string;
  args: Value[];                  // objects in resultHeap
  firstStep: number | null;       // steps[firstStep..lastStep]; null = not recorded (budget)
  lastStep: number | null;
  result: Value;                  // copied right after the call (LeetCode serialises it then)
  error?: string;                 // this op raised / was stopped; later ops did not run
}

interface Trace {
  version: 3;                     // v2: added "deque" heap objects; v3: added optional `ops`
  language: "python" | "javascript" | "java" | "cpp";
  status: "ok" | "exception" | "step_limit" | "killed";
  result?: Value;                 // the method's return value
  resultHeap?: Record<string, HeapObj>;
  steps: Step[];                  // recorded steps (capped by recordBudget)
  totalLineEvents: number;        // counted even after recording stops
  lineCounts: Record<number, number>;
  callCounts: Record<string, number>;          // key: func + serialized args
  loopStateRepeats?: { line: number; state: string; count: number }[];
  error?: string;
  ops?: DesignOpRecord[];         // design problems only; `result` is then the list of op results
}
```
- Object identity = Python `id()`, so aliasing and cycles render correctly.
- Two budgets: `recordBudget` (default 50k steps with snapshots) and `countBudget`
  (default 5M line events, counting only, used for TLE analysis).
- Containers over 200 items are recorded as `truncated`.

## Python harness rules
- Design problems: `run_design(code, design_json, ...)` builds the class with the constructor
  args, then calls each op in order under one tracer, recording `ops` (see the contract). An op
  that raises stops the sequence, as on LeetCode. `self` fields of any non-node class are shown
  as `self.x` locals (`ui/locals.ts`), so the object's state is drawn as structures.
- User code is compiled with filename `<solution>`; trace ONLY frames whose
  `co_filename == "<solution>"`. Ignore harness and library frames.
- Provide LeetCode's helper classes (ListNode, TreeNode, Node for graphs, etc.) and
  `from typing import *`, `collections`, `heapq`, `math`, `bisect`, `functools`
  pre-imported, matching LeetCode's environment.
- Instantiate `Solution()` and call the method named in metaData with the built args.
- For loop-state repeats: at each line event, hash (line, serialized locals of the
  current frame); if the same hash repeats more than N times in a row-cycle, record it.
  That is the infinite-loop signal. Hashing starts once a line ran 1,000 times and stops
  for a line once one state repeated 1,000 times (so `count` caps at 1,000; hashing every
  run made stuck loops ~10x slower to trace).
- Speed numbers: Pyodide + tracer counts ~1M lines/s (recordBudget 0), ~0.6M/s while
  recording. Speed verdicts use line runs, not wall time (≤1e7 ok, ≤1e8 risky).

## JavaScript / TypeScript tracer (`src/tracer/js/`)
- MV3's CSP bans `eval`/`new Function` on extension pages, so user JS runs in **QuickJS
  compiled to wasm** (`quickjs-emscripten-core` + `@jitl/quickjs-wasmfile-release-sync`, bundled
  by Vite; never a CDN) inside `javascript.worker.ts`. Fresh runtime per job, 256 MB memory cap,
  stack limit, and an interrupt deadline as a safety net behind the line budget.
- `instrument.ts` (acorn) inserts hooks as text at exact positions and NEVER adds newlines, so
  line numbers stay the editor's: `__t.L(line)&&__t.S(()=>({vars}))` before each statement in a
  function and in loop tests; enter/exit wrappers on every function; `return __t.R(f,(x))`;
  `__t.K(e)` at the top of each catch (rethrows the stop signal, so user try/catch can't swallow
  it). Test-less loops (`for(;;)`, for-of/in) also get a hook at the start of the body, or an
  empty `for(;;){}` would never be counted. Never wrap a label's body (`continue outer`).
- Snapshots: params/catch params and `var` declared earlier are read directly; `let`/`const`
  only once declared, through `__t.tv(() => x)` (TDZ-safe); variables from enclosing functions
  only if this function references them; `this` (guarded, it throws before `super()`). The
  snapshot closure is only created when recording or loop-hashing, so counting stays fast.
- `runtime.js` mirrors harness.py's limits and output (version 3). JS `Map` and plain objects
  are `dict`, `Set` is `set`, class instances are fields with the constructor name (`_Node` is
  shown as `Node`). `undefined` is `{t:"none", v:"undefined"}`, `null` is `{t:"none", v:null}`.
  LeetCode helpers (`ListNode`, `TreeNode`, `_Node`, `console`) are set as configurable global
  properties so a solution may declare its own `class ListNode`. Top-level `class`/`let` are not
  on `globalThis`, so the instrumented code ends with `__t.exp({...})` handing them over.
- TypeScript: `sucrase` strips types (keeps lines). `async`/generator functions: refused clearly.
- Not provided yet: LeetCode's preloaded JS libraries (lodash, `@datastructures-js/*`); a
  ReferenceError for them gets a hint. Which libraries/versions LeetCode really ships is not
  confirmed (its help page refuses automated fetches).
- Speed (Node QuickJS): ~1.5M lines/s counting only, ~1.0M/s while recording. Loop-state
  counts use a Map (`Object.keys(...).length` per hashed line made it 6x slower).
- Speed verdict limits for JavaScript are 10x Python's (`limitsFor`): V8 vs CPython, a cautious
  estimate, not measured.

## C++ tracer (`src/tracer/native/`)
- Toolchain: `@yowasp/clang` (Clang/LLD 22 compiled to wasm, with libc++ and a WASI sysroot),
  copied to `public/clang/` by `scripts/build-clang-assets.mjs` (never a CDN). It also builds,
  once, the **precompiled header** (`pre.h.pch`: the standard headers + `algotrace.hpp`) and
  **`algotrace_rt.o`** (the runtime's non-template code, `ALGOTRACE_IMPL`); a stamp file
  rebuilds them when the compiler, flags (`config.json`) or headers change. The PCH must match
  the compile flags exactly. Compiling the runtime inline into each solution tripled compile
  time (codegen, not parsing, is the cost); -O0 is 2x slower than -O1 here.
- `instrument.ts` (web-tree-sitter + the C++ grammar; positions are UTF-16 indexes) inserts
  hooks without newlines: `__AT_FN` at each function body start (RAII frame), `__AT_L` before
  statements and in loop tests, `__AT_END` before a body's closing brace (so a fall-through
  return never reads dead locals), returns rewritten to `{T __atr = expr; return
  __atf.ret(std::move(__atr)); }` using the WRITTEN return type (unknown/auto/reference:
  record the return without its value), and a friend `__at_expand` in every class so the
  serializer can read private fields. Snapshot lambdas capture by reference; values are
  written by templates (`Enc::v`), so the instrumenter needs names, not types.
- `driver.ts` generates `main` (inputs as C++ literals, `Solution().method(...)` or the design
  ops) and calls through `__at::call_report`: `if constexpr` only discards a branch in a template.
- The program writes JSON lines to fd 3 (steps, result, ops, end); `engine.ts` (WASI shim
  `@bjorn3/browser_wasi_shim`) attaches stdout to steps and assembles the Trace. The budget stop
  writes the end line and `_Exit`s (compiled with `-fno-exceptions`: no try/catch). Sanitizers
  in trap mode (`-fsanitize=null,bounds,signed-integer-overflow,... -fsanitize-trap=all`) plus
  libc++ hardening turn LeetCode-style runtime errors into wasm traps, reported at the last
  recorded line. Stack: 16 MB (`-Wl,-z,stack-size`); wasm-ld's default 64 KB is too shallow.
- Size: ~48 MB zipped / ~150 MB installed in total. Speed: ready ~2.6 s, then ~1.5-2 s per
  trace in Chromium (compile + run); hooked loops run ~390M lines/s counting.
- Known gaps: each run recompiles (inputs are baked into `main`), so the complexity estimate
  is slow for C/C++; no exceptions.

## C tracer (same worker and toolchain; `instrumentC.ts`, `driverC.ts`, `algotrace_c.h`)
- The solution is compiled AS C (`config.json` cflags; `malloc` without a cast is C, not C++)
  with `-include algotrace_c.h`; the generated `main` is C++ (PCH) and calls it `extern "C"`,
  so inputs, results and the serializer are shared with C++. Calls are `::name(...)`: with
  `using namespace std`, a C function named `merge` would otherwise meet `std::merge`.
- No lambdas in C: hooks register variables as (name, kind, ADDRESS) and the runtime reads
  them live at record time. Kinds: `_Generic` for scalars (`__AT_K`), and from the declared
  type for arrays (`sizeof`, VLAs too), pointer+size pairs, `int**` + ColSize, user structs
  (a generated `__at_x_T` field writer, prototyped after the struct, defined after the code).
  Kind codes live in `algotrace_kinds.h`, shared by C and C++ (they must match).
- LeetCode's C conventions (confirmed on 1, 56 Merge Intervals, 146 LRU Cache, 2026-12-24):
  every `T[]` param is followed by `pSize`, `T[][]` by `pSize, pColSize`; array results add
  `int* returnSize` (and `int** returnColumnSizes`); metaData lists none of these. The driver
  fills them from the function's own parameter list. A pointer is sized by `<name>Size`
  (`Len`, `Length`, `Count`, ...), or by `*returnSize` when it is the returned variable.
  `returnSize`/`returnColumnSizes` are shown by what they point at.
- Design problems in C: `typedef struct {...} LRUCache;` with `lRUCacheCreate`,
  `lRUCacheGet`, ... (class name with a lowercase first letter + capitalised method).
- Not yet: uthash (LeetCode C allows it), arrays of structs by value.

## Browsers (one codebase; never a per-browser branch)
- `npm run build` → `dist/chrome-mv3` (Chrome, Edge, Brave, Opera, Vivaldi, Arc);
  `npm run build:firefox` → `dist/firefox-mv3` (MV3 forced in `wxt.config.ts`: WXT defaults
  Firefox to MV2). `zip` / `zip:firefox` make store zips (+ the source zip AMO asks for);
  `.github/workflows/release.yml` builds both on a `v*` tag and attaches them to a Release.
- Differences live in two places only: the manifest function in `wxt.config.ts` (Firefox: no
  `sidePanel` permission; `browser_specific_settings.gecko` with the add-on id,
  `strict_min_version` 128 for MAIN-world content scripts, `data_collection_permissions: none`)
  and `background.ts` (`import.meta.env.FIREFOX`: the toolbar click toggles
  `sidebarAction`; Chrome uses `sidePanel.setPanelBehavior`). WXT turns the side panel into
  Firefox's `sidebar_action`.
- Testing Firefox: the installed Firefox is a snap. Drive it headless through its built-in
  WebDriver BiDi (`--remote-debugging-port`, `webExtension.install`, `network.provideResponse`
  for fake leetcode.com), profile under `~/snap/firefox/common/` (the snap can't see /tmp).
  Close it with BiDi `browser.close`: snap's AppArmor profile refuses signals from the agent.

## LeetCode endpoints (confirmed on the live site, 2026-12-22)
Real samples live in `tests/fixtures/judge/`; parsing is in `src/leetcode/judge.ts`.
- Run: `POST /problems/<slug>/interpret_solution/` (body `data_input` = all cases, one
  line per param) → `interpret_id`. Submit: `POST /problems/<slug>/submit/` → `submission_id`.
- Both poll `GET /submissions/detail/<id>/check/` until `state: "SUCCESS"`. Submit may
  instead poll `/submissions/detail/<id>/v2/check/` (states PENDING → RUNNING_TESTS →
  SUCCESS, same final fields) — LeetCode serves both, so match either.
- `status_code`: 10 Accepted, 11 Wrong Answer, 14 TLE, 15 Runtime Error.
- Run quirk: a wrong answer still has `status_msg: "Accepted"`; use `correct_answer` /
  `compare_result` ("101" = case 2 failed). Run RE/TLE don't say which case failed.
- Submit failures carry `last_testcase`, `code_output`, `expected_output`.
- "Manual" problems (e.g. 141) list driver-only params like `pos` in metaData.
- Design problems (355 Design Twitter, 146 LRU Cache; fixtures in `tests/fixtures/design/`):
  metaData `{classname, constructor: {params}, methods: [{name, params, return}], systemdesign: true}`.
  Ignore top-level `params` there (LRU Cache has a meaningless `[inputs, inputs]`), and read
  `constructor` only as an own key (`designCtorParams`): every JS object inherits one.
  A test case is 2 lines: `["LRUCache","put",...]` then `[[2],[1,1],...]`; the expected output
  is one list, one entry per op (`null` for void). The description writes Input/Output on their
  own lines, without a colon. Run/Submit responses for design problems: not captured yet.

## Removed on purpose (2026-12-24)
The Check tab (reference solution + input shrinking, edge cases, expectation markers,
invariants) and Explain (Claude API, options page, `@anthropic-ai/sdk`) were removed at the
user's request; they are in git history before that date. The extension now makes no network
calls outside leetcode.com and needs no `storage` permission.

## UI principles
- The user's problem is "my idea is right but I can't see where the code disagrees
  with it". Favor clarity over completeness.
- Panel layout: compact top (input folds to one line, result chips), then tabs (Structures,
  Variables, Recursion, Speed) and the step bar; below, the code on the left and the tab on
  the right (`useSplit`: draggable, remembered), **Expand** hides the code.
- Arrays: boxes with index labels; int locals the code subscripts a sequence with
  (`nums[write]`, `s[a:b]`, `for k in range(len(arr))`, `enumerate`) are drawn as arrows under
  that sequence, whatever they are called (`indexUsage` reads the source). Names that look like
  pointers (i, j, k, l, r, lo, hi, left, right, mid, start, end, slow, fast) are the fallback
  when the code never subscripts with them. Only valid indices (0..len) get an arrow.
- Linked lists: nodes + arrows, cycles shown; pointer variables labelled on nodes.
- Trees: tidy layout in SVG; current node highlighted.
- Graphs: Cytoscape, visited/queue/stack state coloured.
- Recursion: call-stack panel + recursion tree built from call/return events;
  duplicate (func, args) nodes highlighted (missing memoization).
- Always highlight what changed since the previous step.

## Working agreements
- Before coding a phase, write a short plan (files, functions, risks) and wait for
  approval.
- Small commits per working piece. Keep modules small and typed.
- LeetCode's DOM and endpoints can change: isolate all LeetCode-specific code in
  `src/leetcode/` and fail gracefully with a clear message if something isn't found.
- Never automate submissions or spam LeetCode's endpoints; only react to actions the
  user takes.
- When unsure about a LeetCode endpoint or response shape, add logging and ask me to
  run it and paste the output instead of guessing.
