// Side panel -> active LeetCode tab (via the content-script relay).
import { askTab, hasTabsApi, NOT_A_PROBLEM, NOT_CONNECTED, PROBLEM_URL, type GetContextResponse, type RelayGetContextRequest } from '../shared/messages';

export async function getPageContext(): Promise<GetContextResponse & { tabId?: number }> {
  // Docked inside the page in Firefox: no `tabs` API here, the background asks for us.
  if (!hasTabsApi()) {
    try {
      return (await chrome.runtime.sendMessage({ type: 'LCVD_RELAY_GET_CONTEXT' } satisfies RelayGetContextRequest)) as
        GetContextResponse & { tabId?: number };
    } catch {
      return { ok: false, error: NOT_CONNECTED };
    }
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url?.startsWith(PROBLEM_URL)) return { ok: false, error: NOT_A_PROBLEM };
  return askTab(tab.id);
}
