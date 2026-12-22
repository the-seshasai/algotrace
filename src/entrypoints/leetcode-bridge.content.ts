// MAIN-world bridge: has access to window.monaco and same-origin fetch, but no chrome.* APIs.
import { readPageContext } from '../leetcode/context';
import { BRIDGE_SOURCE, isBridgeRequest, type BridgeResponse } from '../shared/messages';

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
  },
});
