// Side panel -> active LeetCode tab (via the content-script relay).
import type { GetContextRequest, GetContextResponse } from '../shared/messages';

export async function getPageContext(): Promise<GetContextResponse & { tabId?: number }> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url?.startsWith('https://leetcode.com/problems/')) {
    return { ok: false, error: 'Open a LeetCode problem (leetcode.com/problems/…) in the active tab.' };
  }
  try {
    const res = (await chrome.tabs.sendMessage(tab.id, {
      type: 'LCVD_GET_CONTEXT',
    } satisfies GetContextRequest)) as GetContextResponse | undefined;
    return res ? { ...res, tabId: tab.id } : { ok: false, error: 'No answer from the page. Reload the LeetCode tab.' };
  } catch {
    return {
      ok: false,
      error: 'The extension is not connected to this tab yet. Reload the LeetCode tab and try again.',
    };
  }
}
