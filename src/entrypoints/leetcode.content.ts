// Isolated-world relay: side panel <-> page bridge. Also toggles the in-page dock.
import { isDockShortcut, toggleDock } from '../dock/dock';
import {
  CS_SOURCE,
  isBridgeJudge,
  isBridgeResponse,
  isGetContextRequest,
  type JudgePush,
  type BridgeRequest,
  type GetContextResponse,
} from '../shared/messages';

const TIMEOUT_MS = 10_000;

function askBridge(): Promise<GetContextResponse> {
  const id = crypto.randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      window.removeEventListener('message', onMessage);
      resolve({ ok: false, error: 'The LeetCode page did not answer. Try reloading the tab.' });
    }, TIMEOUT_MS);
    function onMessage(ev: MessageEvent) {
      if (ev.source !== window || !isBridgeResponse(ev.data) || ev.data.id !== id) return;
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve({ ok: true, context: ev.data.context });
    }
    window.addEventListener('message', onMessage);
    const req: BridgeRequest = { source: CS_SOURCE, id, type: 'GET_CONTEXT' };
    window.postMessage(req, location.origin);
  });
}

export default defineContentScript({
  matches: ['https://leetcode.com/problems/*'],
  runAt: 'document_idle',
  main() {
    chrome.runtime.onMessage.addListener((msg: unknown, _sender, sendResponse) => {
      if (!isGetContextRequest(msg)) return false;
      void askBridge().then(sendResponse);
      return true; // async response
    });
    // After the extension is reloaded, this script keeps running in tabs that weren't
    // refreshed, but chrome.runtime is dead and calls throw "Extension context
    // invalidated" synchronously. Detect that and detach quietly.
    const alive = () => {
      try {
        return !!chrome.runtime?.id;
      } catch {
        return false;
      }
    };
    const detach = () => {
      window.removeEventListener('message', onJudge);
      window.removeEventListener('keydown', onKey, true);
    };

    // Forward Run/Submit results to the panel (if one is open).
    const onJudge = (ev: MessageEvent) => {
      if (ev.source !== window || !isBridgeJudge(ev.data)) return;
      if (!alive()) return detach();
      const push: JudgePush = { type: 'LCVD_JUDGE_RESULT', raw: ev.data.raw };
      try {
        chrome.runtime.sendMessage(push).catch(() => {
          /* no panel open */
        });
      } catch {
        detach();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (!isDockShortcut(e)) return;
      if (!alive()) {
        detach();
        return; // let the fresh script (after a refresh) handle it
      }
      e.preventDefault();
      e.stopPropagation();
      toggleDock(chrome.runtime.getURL('/sidepanel.html'));
    };
    window.addEventListener('message', onJudge);
    window.addEventListener('keydown', onKey, true);
  },
});
