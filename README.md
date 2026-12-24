<p align="center">
  <img src="assets/logo.svg" width="112" alt="AlgoTrace logo">
</p>

<h1 align="center">AlgoTrace</h1>

<p align="center"><b>A visual debugger for LeetCode.</b> Not affiliated with or endorsed by LeetCode.</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-blue.svg" alt="GPL-3.0 license"></a>
  <img src="https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4.svg" alt="Chrome MV3">
  <img src="https://img.shields.io/badge/language-Python%203-3776AB.svg" alt="Python 3">
</p>

<p align="center">
  <img src="docs/media/live-linked-list.gif" width="720" alt="Stepping through Reverse Linked List on leetcode.com">
</p>

AlgoTrace is a Chrome extension that runs your LeetCode solution step by step, in a side panel next to
the problem. It shows how every variable, array, linked list, tree and graph changes, and
helps you see where your code stops doing what you meant it to do.

- **Step through your code**: play, pause and scrub through every line it ran.
- **See your data structures**: arrays with your index variables (`i`, `left`, `write`,
  whatever your code indexes with) drawn as arrows, linked lists (cycles included), trees, grids, dicts, sets and graphs.
- **Wrong Answer?** Mark the value you expected and find the line where the code went
  another way. You can also shrink the failing input to the smallest one that still fails.
- **Time Limit Exceeded?** See the hottest lines, infinite loops, repeated recursive
  calls (missing memoization), and an estimate of your solution's complexity.
- **Failed a Submit?** The failing test case is picked up automatically, ready to trace.
- **Runs on your computer.** Your code runs in the browser (Python compiled to
  WebAssembly). Nothing is uploaded, except to Claude when you click *Explain*, which is
  optional.

> **Languages:** **Python3**, **JavaScript**, **TypeScript**, **C++** and **C** (pick one in
> LeetCode's language menu). Everything runs in your browser; C and C++ are compiled by a copy
> of Clang that ships inside the extension.

---

## See it in action

Recorded on leetcode.com with the extension's side panel. The full tour is one video:
[live-full-demo.mp4](docs/media/live-full-demo.mp4) (2½ min).

| | |
|---|---|
| **Arrays and pointers**: `i`, `l`, `r` drawn as arrows<br><img src="docs/media/live-two-pointers.gif" width="420" alt="3Sum with pointer arrows"> | **Trees**: tidy layout, current node highlighted<br><img src="docs/media/live-tree.gif" width="420" alt="Maximum depth of a binary tree"> |
| **Recursion tree**: repeated calls flagged (missing memo)<br><img src="docs/media/live-recursion.gif" width="420" alt="Fibonacci recursion tree"> | **Infinite loop caught**: Speed tab explains why<br><img src="docs/media/live-infinite-loop.gif" width="420" alt="Binary search stuck in a loop"> |
| **Wrong Answer**: shrink to the smallest failing input<br><img src="docs/media/live-wrong-answer.gif" width="420" alt="Shrinking a failing input against a reference"> | |

More features, recorded on a stand-in problem page:

| | | |
|---|---|---|
| **Graphs**: visited, queued and current nodes<br><img src="docs/media/graph.gif" width="280" alt="BFS on a graph"> | **Complexity estimate**: growth vs. the size limit<br><img src="docs/media/complexity.gif" width="280" alt="Complexity estimate for brute-force Two Sum"> | **Submit capture**: failing test loaded for you<br><img src="docs/media/submit.gif" width="280" alt="Time Limit Exceeded captured from Submit"> |

---

## Install

The extension isn't on the Chrome Web Store yet, so you build it and load it yourself.
You need [Node.js](https://nodejs.org/) 20 or newer and Git.

```bash
git clone https://github.com/the-seshasai/algotrace.git
cd algotrace
npm install
npm run build
```

Then load it in Chrome:

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `dist/chrome-mv3` folder.
4. Optional: pin the extension from the puzzle-piece menu so its icon stays in the
   toolbar.

To update: `git pull`, `npm run build`, click ↻ on the extension's card in
`chrome://extensions`, then refresh any open LeetCode tabs.

---

## Quick start

1. Open any problem on [leetcode.com](https://leetcode.com/problemset/) and choose
   **Python3**, **JavaScript**, **TypeScript**, **C++** or **C**.
2. Click the extension icon. The side panel opens with your code and the problem's
   first example already loaded.
3. Click **Trace**.
4. Use the step controls to move through the run:

   | Control | Keyboard |
   |---|---|
   | ⏮ first step / ⏭ last step | |
   | ◀ previous step / ▶\| next step | ← / → |
   | Play / pause | Space |
   | The slider | drag to any step |

   The current line is highlighted in the code view. Whatever changed since the previous
   step is highlighted too.

**Tip:** press **Alt+Shift+D** on a problem page to dock the panel inside the page
instead of Chrome's side panel. Press it again, or click ×, to close it.

---

## The panel

### Input

- **Example** menu: switch between the problem's examples.
- The text box holds one line per parameter, in LeetCode's format (`[2,7,11,15]`, `9`,
  `[1,2,null,3]` for a tree…). Edit it to try your own case. The parameter names and
  types are shown above it.
- **Reload from page**: after you change your code in LeetCode's editor, click this to
  pick up the new version.
- **Stop**: ends a trace that's taking too long.

Under the input you'll see your result, the expected result (when known) and whether
they match.

### Tabs

| Tab | What it shows |
|---|---|
| **Structures** | Your data drawn as pictures: arrays with pointer arrows, 2-D grids, linked lists, trees (current node highlighted), dicts and sets. Graphs, whether an adjacency list or a list of edges, are drawn with visited nodes, the queue or stack, and the current node coloured. |
| **Variables** | Every local variable in the current function, in a tree you can expand. Click 🎯 next to a value to add an *expectation marker* (see below). |
| **Recursion** | Shown only for recursive code. The tree of calls, with calls that repeat the same arguments highlighted, a sign of missing memoization. |
| **Speed** | Why your code is slow: see *Time Limit Exceeded* below. |
| **Check** | Tools for wrong answers: see *Wrong Answer* below. |

Next to the tabs you'll also find the **Call stack** (click a frame to look at its
variables) and **Printed**, which holds anything your code wrote with `print()`.

---

## Debugging a Wrong Answer

All of these are on the **Check** tab.

**Expectation markers**: "at this point, `count` should be 3." In the Variables tab,
click 🎯 next to a variable, type the value you expected and click **Add marker**. The
Check tab then tells you the first step where the real value differs, and the line that
set it. That's the line to look at.

**Invariants** (Python traces only for now): rules that should always be true. Type one Python expression per line,
for example:

```text
l <= r
len(stack) <= len(s)
```

They're checked at every step, and you're shown the first step where one turned false.

**Reference solution**: paste a simple brute-force solution that uses the same method
name, in Python, JavaScript or TypeScript (it doesn't have to match your editor's language), then:
- **Compare on current input** runs both and shows whether they agree.
- **Shrink failing input** looks for the smallest input where your answer and the
  reference disagree. Click **Trace this input** to step through it, or **Copy for LeetCode** to
  copy it, then paste it into LeetCode's *Testcase → Source* tab to run it there.

**Edge cases**: **Run edge cases** tries inputs built from the problem's constraints
(smallest sizes, largest values, duplicates, negatives…) and lists the ones where your
code crashed, was too slow, or (with a reference solution) disagreed.

**Explain (Claude)**: optional. One click sends your code, the failing input and a
summary of the trace to Claude, which explains which assumption the input breaks. See
[Explain setup](#optional-explain-with-claude).

---

## Debugging Time Limit Exceeded

Open the **Speed** tab after a trace.

- **Summary**: whether the run looks like an infinite loop (the same state repeating),
  repeated subproblems in recursion, or just too much work for the input size. Click
  **Go to line N** to jump there.
- **Hottest lines**: how many times each line ran. The code view turns into a heat map
  while this tab is open.
- **Complexity estimate**: **Estimate complexity** runs your code on growing inputs and
  estimates its growth (O(n), O(n²), O(2ⁿ)…), compared with the problem's size limits.

An endless loop won't freeze anything: tracing stops after a fixed number of steps and
the panel tells you what it found.

---

## Design problems

Problems like **Design Twitter**, **LRU Cache** or **Min Stack**, where you write a class and
LeetCode calls its methods in a sequence, work too. The input is two lines: the operations,
then their arguments.

```text
["LRUCache","put","put","get","put","get"]
[[2],[1,1],[2,2],[1],[3,3],[2]]
```

- **Operations timeline:** a strip of chips (`#1 LRUCache(2)`, `#2 put(1, 1)`, …) above the
  code. The current one is highlighted while you step; click one to jump to it.
- **Per-operation check:** when the expected output is known, each chip gets ✓ or ✗, and the
  result says e.g. "9 of 10 operations match · First wrong: #6 get(2) expected -1, got 2",
  with a **Go to op #6** button.
- **Your object's state** (`self.cache`, `self.tweets`, …) is drawn on the Structures tab.
- **Check tab:** paste a simple reference class with the same name and methods, then
  **Shrink failing input** cuts the sequence down to the few operations that still break it.
  **Trace this input** then shows the reference's answers as the expected ones.
- Not yet for design problems: **Edge cases** and the **complexity estimate**.

---

## Run and Submit results

When you click **Run** or **Submit** on LeetCode, the panel shows the result in a banner
at the top:

- For a **Wrong Answer, Runtime Error or TLE**, the failing test case is loaded for you.
  Click **Trace this input**, or tick **Auto-trace failures** to start tracing right away.
- The expected output from LeetCode is used to mark your result right or wrong.

The extension only reads the results of actions you take. It never runs or submits
anything on LeetCode by itself.

---

## Optional: Explain with Claude

*Explain* is turned off until you set it up, and it uses your own
[Claude API key](https://console.anthropic.com/settings/keys).

1. In `chrome://extensions`, open the extension's **Details → Extension options** (or
   click **Set up Explain** on the Check tab).
2. Tick **Enable the Explain button**, paste your API key, pick a model and effort level, and click
   **Save**.
3. On the Check tab, click **show what will be sent** to see the exact text, then
   **Explain this failure**.

- The key is stored only in this browser (`chrome.storage.local`). Click **Remove key**
  to delete it.
- Nothing is sent until you click the button, and only to `api.anthropic.com`.
- Usage is billed to your Anthropic account. A single explanation usually costs a few
  cents on the default model.

---

## Privacy

- Your code and inputs are traced inside your browser. No server of ours is involved.
- The extension reads only leetcode.com pages: your editor's code, the problem details,
  and the results of the Runs and Submits you make.
- The only other network call is *Explain*, and only when you click it.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| "AlgoTrace supports Python3, JavaScript, TypeScript, C++ and C" | Switch LeetCode's language menu to one of those, then click **Reload from page**. |
| C++ says "Loading the C++ compiler…" | The first C++ trace after opening the panel loads the compiler (a few seconds). Each trace then compiles your code (about 2 s). |
| C++ "Runtime error: a safety check stopped the program" | Your code hit a null pointer, an index out of range, signed integer overflow or division by zero — the same things LeetCode reports as runtime errors. The error names the line. |
| "… is not defined (LeetCode preloads some libraries …)" | LeetCode's JavaScript has libraries like `MinPriorityQueue` built in; AlgoTrace doesn't provide them yet. |
| The panel says it can't find the editor or problem | Refresh the LeetCode tab. LeetCode may also have changed its page; please open an issue. |
| "Extension context invalidated" after updating | Refresh the LeetCode tab after reloading the extension. |
| My edit isn't being traced | Click **Reload from page**. |
| The first trace is slow | The first trace loads the Python runtime (a few seconds). Later traces are fast. |
| A large input says *truncated* | Containers over 200 items are shortened in the views to keep things fast. Try a smaller input. |

---

## For developers

```bash
npm install        # also copies Pyodide into public/pyodide
npm run dev        # dev build with reload
npm test           # Vitest (includes the Python tracer running in real Pyodide)
npm run compile    # type-check
npm run build      # production build -> dist/chrome-mv3
```

[CLAUDE.md](CLAUDE.md) describes the architecture, the trace format the tracer
produces, and the LeetCode endpoints the extension reads. In short:

- The Python tracer only records each step.
- Everything else (visuals, wrong-answer and slow-code analysis) is a pure function over
  that recording.
- All LeetCode-specific code lives in `src/leetcode/`.

Built with [WXT](https://wxt.dev/), React, TypeScript, [Pyodide](https://pyodide.org/)
and [Cytoscape.js](https://js.cytoscape.org/).

---

## License

Copyright (C) 2026 the-seshasai

AlgoTrace is free software: you can redistribute it and/or modify it under the terms of
the [GNU General Public License](LICENSE) as published by the Free Software Foundation,
either version 3 of the License, or (at your option) any later version. It is distributed
in the hope that it will be useful, but WITHOUT ANY WARRANTY; see the license for details.

In short: you may use, study, share and change it, but if you distribute a changed version
you must release its source under the same license.

Earlier versions, up to and including commit b8ea8f7, were released under the MIT license
and remain available under it.

"LeetCode" is a trademark of its owner. AlgoTrace is an independent project and is not
affiliated with or endorsed by LeetCode.
