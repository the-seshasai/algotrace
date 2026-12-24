import type { ProblemInfo } from './metadata';
import type { RawJudge } from '../leetcode/judge';

// ---- side panel <-> content script (chrome.runtime / chrome.tabs messaging) ----

export interface GetContextRequest {
  type: 'LCVD_GET_CONTEXT';
}

export interface PageContext {
  code: string | null;
  language: string | null; // Monaco language id, e.g. "python"
  problem: ProblemInfo | null;
  errors: string[]; // human-readable problems found while reading the page
}

export type GetContextResponse = { ok: true; context: PageContext } | { ok: false; error: string };

export function isGetContextRequest(m: unknown): m is GetContextRequest {
  return typeof m === 'object' && m !== null && (m as { type?: unknown }).type === 'LCVD_GET_CONTEXT';
}

/** Docked panel -> background: "ask the tab I'm docked in". In Firefox an extension page
 *  inside a web page has no `tabs` API, so the background forwards for it (`sender.tab`). */
export interface RelayGetContextRequest {
  type: 'LCVD_RELAY_GET_CONTEXT';
}

export function isRelayGetContextRequest(m: unknown): m is RelayGetContextRequest {
  return typeof m === 'object' && m !== null && (m as { type?: unknown }).type === 'LCVD_RELAY_GET_CONTEXT';
}

/** Port the docked panel (no `tabs` API) opens to the background to receive its tab's
 *  Run/Submit results: Firefox doesn't deliver a content script's runtime message to an
 *  extension page embedded in that same page. */
export const DOCK_PORT = 'lcvd-dock';

/** False in an extension page embedded in a web page in Firefox (the Alt+Shift+D dock). */
export const hasTabsApi = (): boolean => typeof (chrome as { tabs?: { query?: unknown } }).tabs?.query === 'function';

export const PROBLEM_URL = 'https://leetcode.com/problems/';
export const NOT_A_PROBLEM = 'Open a LeetCode problem (leetcode.com/problems/…) in the active tab.';
export const NOT_CONNECTED = 'The extension is not connected to this tab yet. Reload the LeetCode tab and try again.';
export const NO_ANSWER = 'No answer from the page. Reload the LeetCode tab.';

/** Background / side panel: ask the content script in `tabId` for the page context. */
export async function askTab(tabId: number): Promise<GetContextResponse & { tabId?: number }> {
  try {
    const res = (await chrome.tabs.sendMessage(tabId, { type: 'LCVD_GET_CONTEXT' } satisfies GetContextRequest)) as
      | GetContextResponse
      | undefined;
    return res ? { ...res, tabId } : { ok: false, error: NO_ANSWER };
  } catch {
    return { ok: false, error: NOT_CONNECTED };
  }
}

// ---- content script <-> page bridge (window.postMessage) ----

export const CS_SOURCE = 'lcvd-content';
export const BRIDGE_SOURCE = 'lcvd-bridge';

export interface BridgeRequest {
  source: typeof CS_SOURCE;
  id: string;
  type: 'GET_CONTEXT';
}

export interface BridgeResponse {
  source: typeof BRIDGE_SOURCE;
  id: string;
  context: PageContext;
}

export function isBridgeRequest(m: unknown): m is BridgeRequest {
  const x = m as Partial<BridgeRequest> | null;
  return !!x && x.source === CS_SOURCE && typeof x.id === 'string' && x.type === 'GET_CONTEXT';
}

export function isBridgeResponse(m: unknown): m is BridgeResponse {
  const x = m as Partial<BridgeResponse> | null;
  return !!x && x.source === BRIDGE_SOURCE && typeof x.id === 'string' && typeof x.context === 'object';
}

// ---- Run/Submit results: page bridge -> content script -> panel (pushed, not requested) ----

export interface BridgeJudgeEvent {
  source: typeof BRIDGE_SOURCE;
  type: 'JUDGE';
  raw: RawJudge;
}

export interface JudgePush {
  type: 'LCVD_JUDGE_RESULT';
  raw: RawJudge;
}

export function isBridgeJudge(m: unknown): m is BridgeJudgeEvent {
  const x = m as Partial<BridgeJudgeEvent> | null;
  return !!x && x.source === BRIDGE_SOURCE && x.type === 'JUDGE' && typeof x.raw === 'object' && x.raw !== null;
}

export function isJudgePush(m: unknown): m is JudgePush {
  const x = m as Partial<JudgePush> | null;
  return !!x && x.type === 'LCVD_JUDGE_RESULT' && typeof x.raw === 'object' && x.raw !== null;
}
