// Observes LeetCode's own Run/Submit traffic in the page (MAIN world). Read-only: it
// clones responses and never sends, delays or changes a request.
//
//   POST /problems/<slug>/interpret_solution/  {data_input}  -> {interpret_id}
//   POST /problems/<slug>/submit/                            -> {submission_id}
//   GET  /submissions/detail/<id>/check/     (polled)         -> {state: "SUCCESS", ...}
//   GET  /submissions/detail/<id>/v2/check/  (Submit, seen 2026-12-22; states PENDING ->
//        RUNNING_TESTS -> SUCCESS, same final shape)
import type { RawJudge } from './judge';

const RUN_URL = /\/problems\/[^/]+\/interpret_solution\/?(\?|$)/;
const SUBMIT_URL = /\/problems\/[^/]+\/submit\/?(\?|$)/;
const CHECK_URL = /\/submissions\/detail\/([^/]+)\/(?:v\d+\/)?check\/?(\?|$)/;

type FetchFn = typeof fetch;

function urlOf(input: Parameters<FetchFn>[0]): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function bodyText(init: Parameters<FetchFn>[1]): string | null {
  return typeof init?.body === 'string' ? init.body : null;
}

/** Wraps `target.fetch` (window by default). Returns an unwrap function (used by tests). */
export function watchJudge(onResult: (r: RawJudge) => void, target: { fetch: FetchFn } = window): () => void {
  const original = target.fetch;
  const pending = new Map<string, { source: 'run' | 'submit'; dataInput?: string }>();
  const done = new Set<string>();

  async function inspect(url: string, init: Parameters<FetchFn>[1], res: Response): Promise<void> {
    if (RUN_URL.test(url)) {
      const req = JSON.parse(bodyText(init) ?? '{}') as { data_input?: unknown };
      const body = (await res.clone().json()) as { interpret_id?: unknown };
      if (typeof body.interpret_id === 'string') {
        done.delete(body.interpret_id);
        pending.set(body.interpret_id, {
          source: 'run',
          dataInput: typeof req.data_input === 'string' ? req.data_input : undefined,
        });
      }
      return;
    }
    if (SUBMIT_URL.test(url)) {
      const body = (await res.clone().json()) as { submission_id?: unknown };
      if (body.submission_id !== undefined) {
        done.delete(String(body.submission_id));
        pending.set(String(body.submission_id), { source: 'submit' });
      }
      return;
    }
    const m = CHECK_URL.exec(url);
    if (!m?.[1]) return;
    const id = decodeURIComponent(m[1]);
    if (done.has(id)) return;
    const check = (await res.clone().json()) as Record<string, unknown>;
    // Re-check after the await: two polls can both reach SUCCESS before either is handled.
    if (check.state !== 'SUCCESS' || done.has(id)) return;
    done.add(id);
    const info = pending.get(id) ?? { source: id.startsWith('runcode') ? 'run' : 'submit' };
    pending.delete(id);
    onResult({ ...info, check });
  }

  const wrapped: FetchFn = async function (this: unknown, input, init) {
    const res = await original.call(this ?? target, input, init);
    try {
      const url = urlOf(input);
      if (RUN_URL.test(url) || SUBMIT_URL.test(url) || CHECK_URL.test(url)) {
        inspect(url, init, res).catch((e: unknown) => console.warn('[AlgoTrace] could not read judge response', url, e));
      }
    } catch {
      /* never break LeetCode */
    }
    return res;
  };
  target.fetch = wrapped;
  return () => {
    if (target.fetch === wrapped) target.fetch = original;
  };
}
