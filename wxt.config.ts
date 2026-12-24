import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  outDir: 'dist', // visible folder (file pickers hide dot-folders like .output)
  manifestVersion: 3, // Firefox too (WXT defaults Firefox to MV2)
  // Source zip for addons.mozilla.org reviewers: our code only. Pyodide, Clang and the
  // tree-sitter grammars come from npm (`npm install` rebuilds public/ the same way).
  zip: { excludeSources: ['public/pyodide/**', 'public/clang/**', 'public/tree-sitter/**', 'docs/media/**', 'dist/**'] },
  modules: ['@wxt-dev/module-react'],
  // One codebase, one manifest per browser: `wxt build` (Chrome, Edge, Brave, Opera…) and
  // `wxt build -b firefox`. WXT turns the side panel into Firefox's sidebar_action.
  manifest: ({ browser }) => ({
    name: 'AlgoTrace: visual debugger for LeetCode',
    short_name: 'AlgoTrace',
    description: 'Step through your LeetCode solution line by line and see your arrays, lists, trees and graphs change. Not affiliated with LeetCode.',
    permissions: browser === 'firefox' ? ['tabs'] : ['sidePanel', 'tabs'],
    host_permissions: ['https://leetcode.com/*'],
    action: { default_title: 'Open AlgoTrace' },
    // Lets Alt+Shift+D dock the panel inside LeetCode pages (see src/dock/dock.ts).
    web_accessible_resources: [{ resources: ['sidepanel.html'], matches: ['https://leetcode.com/*'] }],
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
    ...(browser === 'firefox' && {
      browser_specific_settings: {
        gecko: {
          id: 'algotrace@the-seshasai.github.io',
          // 128: MAIN-world content scripts (the page bridge reads LeetCode's editor).
          strict_min_version: '128.0',
          // Nothing is collected or sent anywhere.
          data_collection_permissions: { required: ['none'] },
        },
      },
    }),
  }),
});
