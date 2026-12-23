# LeetCode Visual Debugger

Chrome extension (MV3) that traces your LeetCode Python solution line by line in a side
panel. See [CLAUDE.md](CLAUDE.md) for the architecture and the Trace format.

## Develop

```bash
npm install        # also copies Pyodide into public/pyodide
npm test           # Vitest: input parser + harness running in real Pyodide
npm run compile    # type-check
npm run build      # -> dist/chrome-mv3
```

## Load in Chrome

1. `npm run build`
2. Open `chrome://extensions`, turn on **Developer mode**.
3. **Load unpacked** → choose `dist/chrome-mv3`.
4. Open a problem on leetcode.com (reload the tab if it was already open), pick
   **Python3**, then click the extension's toolbar icon to open the side panel.

Tip: **Alt+Shift+D** on a LeetCode problem page docks the panel inside the page
(press again or click × to close).

Optional: **Explain** (Check tab) asks Claude which assumption your code's failing input
breaks. Turn it on and add your own Claude API key on the extension's options page
(`chrome://extensions` → Details → Extension options). Nothing is sent until you click it.
