import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  outDir: 'dist', // visible folder (file pickers hide dot-folders like .output)
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'AlgoTrace: visual debugger for LeetCode',
    short_name: 'AlgoTrace',
    description: 'Step through your LeetCode solution line by line and see your arrays, lists, trees and graphs change. Not affiliated with LeetCode.',
    permissions: ['sidePanel', 'tabs', 'storage'],
    // api.anthropic.com is used only by the optional Explain button (your own key, on click).
    host_permissions: ['https://leetcode.com/*', 'https://api.anthropic.com/*'],
    action: { default_title: 'Open AlgoTrace' },
    // Lets Alt+Shift+D dock the panel inside LeetCode pages (see src/dock/dock.ts).
    web_accessible_resources: [{ resources: ['sidepanel.html'], matches: ['https://leetcode.com/*'] }],
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
  },
});
