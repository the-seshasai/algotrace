// MAIN-world bridge: has access to window.monaco, same-origin fetch and LeetCode's own
// fetch calls, but no chrome.* APIs.
import { readPageContext } from '../leetcode/context';
import { watchJudge } from '../leetcode/netwatch';
import { BRIDGE_SOURCE, isBridgeRequest, type BridgeJudgeEvent, type BridgeResponse } from '../shared/messages';

export default defineContentScript({
  matches: ['https://leetcode.com/problems/*'],
  world: 'MAIN',
  runAt: 'document_idle',
  main() {
    window.addEventListener('message', (ev: MessageEvent) => {
      if (ev.source !== window || !isBridgeRequest(ev.data)) return;
      const { id } = ev.data;
      void readPageContext().then((context) => {
        const msg: BridgeResponse = { source: BRIDGE_SOURCE, id, context };
        window.postMessage(msg, location.origin);
      });
    });
    // Report Run/Submit results the user triggers (observe only).
    watchJudge((raw) => {
      const msg: BridgeJudgeEvent = { source: BRIDGE_SOURCE, type: 'JUDGE', raw };
      window.postMessage(msg, location.origin);
    });
  },
});
