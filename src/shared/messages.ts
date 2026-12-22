import type { ProblemInfo } from './metadata';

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
