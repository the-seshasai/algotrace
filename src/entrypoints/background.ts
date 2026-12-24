// Clicking the toolbar icon opens AlgoTrace: Chrome's side panel, or Firefox's sidebar.
// The only browser-specific code at run time; the manifest differences live in wxt.config.ts.
import { askTab, DOCK_PORT, isJudgePush, isRelayGetContextRequest, NOT_A_PROBLEM, PROBLEM_URL } from '../shared/messages';

interface FirefoxSidebar {
  sidebarAction: { toggle(): Promise<void> };
  action: { onClicked: { addListener(fn: () => void): void } };
}

export default defineBackground(() => {
  // The docked panel (Alt+Shift+D) asks for the page it's docked in. Firefox gives an
  // extension page inside a web page no `tabs` API, so the request comes here.
  // Docked panels without `tabs` also get their tab's Run/Submit results through here.
  const docks = new Map<number, Set<chrome.runtime.Port>>();
  chrome.runtime.onConnect.addListener((port) => {
    const tabId = port.sender?.tab?.id;
    if (port.name !== DOCK_PORT || tabId === undefined) return;
    const set = docks.get(tabId) ?? new Set();
    docks.set(tabId, set.add(port));
    port.onDisconnect.addListener(() => {
      set.delete(port);
      if (set.size === 0) docks.delete(tabId);
    });
  });

  chrome.runtime.onMessage.addListener((msg: unknown, sender, sendResponse) => {
    if (isJudgePush(msg)) {
      const tabId = sender.tab?.id;
      if (tabId !== undefined) docks.get(tabId)?.forEach((p) => p.postMessage(msg));
      return false;
    }
    if (!isRelayGetContextRequest(msg)) return false;
    const tab = sender.tab;
    if (!tab?.id || !tab.url?.startsWith(PROBLEM_URL)) {
      sendResponse({ ok: false, error: NOT_A_PROBLEM });
      return false;
    }
    void askTab(tab.id).then(sendResponse);
    return true; // answer asynchronously
  });

  if (import.meta.env.FIREFOX) {
    // Firefox only lets an extension open its sidebar from a user action, so toggle it
    // straight from the click (no await before it).
    const ff = (globalThis as unknown as { browser: FirefoxSidebar }).browser;
    ff.action.onClicked.addListener(() => void ff.sidebarAction.toggle());
    return;
  }
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((e: unknown) => {
    console.error('[AlgoTrace] setPanelBehavior failed', e);
  });
});
