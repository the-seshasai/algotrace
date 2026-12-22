// State and actions for the wrong-answer tools (Check tab). Orchestration only:
// comparison/shrinking/markers are pure analysis; invariants run in checker.py.
import { useCallback, useEffect, useRef, useState } from 'react';
import { firstMismatch, type Marker, type MarkerResult } from '../analysis/markers';
import { parseConstraints } from '../leetcode/constraints';
import type { Frame } from '../shared/trace';
import { TracerClient } from '../tracer/client';
import type { CheckOutcome } from '../tracer/protocol';
import { judgeOnce, shrinkInput, type Outcome, type ShrinkProgress, type ShrinkResult } from '../tracer/shrinker';
import type { useController } from './useController';

type Controller = ReturnType<typeof useController>;

export type CompareState = { kind: 'idle' } | { kind: 'running' } | { kind: 'done'; outcome: Outcome; input: string } | { kind: 'error'; message: string };
export type ShrinkState =
  | { kind: 'idle' }
  | { kind: 'running'; progress: ShrinkProgress | null }
  | { kind: 'done'; result: ShrinkResult }
  | { kind: 'error'; message: string };

const store = {
  get: (k: string) => localStorage.getItem(k),
  set: (k: string, v: string) => localStorage.setItem(k, v),
};

export function useCheckTools(c: Controller) {
  const slug = c.ctx?.problem?.titleSlug ?? null;
  const [reference, setReferenceState] = useState('');
  const [unordered, setUnorderedState] = useState(false);
  const [invariants, setInvariantsState] = useState('');
  const [compare, setCompare] = useState<CompareState>({ kind: 'idle' });
  const [shrink, setShrink] = useState<ShrinkState>({ kind: 'idle' });
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [markerCheck, setMarkerCheck] = useState<MarkerResult | 'all_ok' | null>(null);
  const [invariantCheck, setInvariantCheck] = useState<CheckOutcome | 'running' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const helper = useRef<TracerClient | null>(null);
  const cancelled = useRef(false);

  // Per-problem saved state.
  useEffect(() => {
    if (!slug) return;
    setReferenceState(store.get(`lcvd.ref.${slug}`) ?? '');
    setInvariantsState(store.get(`lcvd.inv.${slug}`) ?? '');
    const u = store.get(`lcvd.unordered.${slug}`);
    setUnorderedState(u === null ? !!c.ctx?.problem?.anyOrder : u === '1');
    setCompare({ kind: 'idle' });
    setShrink({ kind: 'idle' });
  }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps

  // Markers and checks belong to one trace.
  useEffect(() => {
    setMarkers([]);
    setMarkerCheck(null);
    setInvariantCheck(null);
  }, [c.trace]);

  useEffect(() => () => helper.current?.kill(), []);

  const setReference = (v: string) => {
    setReferenceState(v);
    if (slug) store.set(`lcvd.ref.${slug}`, v);
  };
  const setUnordered = (v: boolean) => {
    setUnorderedState(v);
    if (slug) store.set(`lcvd.unordered.${slug}`, v ? '1' : '0');
  };
  const setInvariants = (v: string) => {
    setInvariantsState(v);
    if (slug) store.set(`lcvd.inv.${slug}`, v);
  };

  const prepare = useCallback(async () => {
    const ctx = await c.refresh();
    const meta = ctx?.problem?.meta;
    if (!ctx?.code || !meta?.name || !meta.params) return { error: 'Need your code and the problem metadata.' } as const;
    if (!/class\s+Solution\b/.test(reference)) return { error: 'Paste a reference solution (a class Solution with the same method) first.' } as const;
    helper.current ??= new TracerClient();
    return {
      runner: helper.current,
      judge: { code: ctx.code, reference, meta, unordered },
      constraints: parseConstraints(ctx.problem?.constraintItems ?? [], meta.params),
    } as const;
  }, [c, reference, unordered]);

  const runCompare = useCallback(async () => {
    setCompare({ kind: 'running' });
    const p = await prepare();
    if ('error' in p) return setCompare({ kind: 'error', message: p.error! });
    const input = c.input;
    const outcome = await judgeOnce(p.runner, p.judge, input);
    setCompare({ kind: 'done', outcome, input });
  }, [prepare, c.input]);

  const runShrink = useCallback(async () => {
    cancelled.current = false;
    setShrink({ kind: 'running', progress: null });
    const p = await prepare();
    if ('error' in p) return setShrink({ kind: 'error', message: p.error! });
    try {
      const result = await shrinkInput(p.runner, {
        ...p.judge,
        constraints: p.constraints,
        input: c.input,
        onProgress: (progress) => setShrink({ kind: 'running', progress }),
        isCancelled: () => cancelled.current,
      });
      setShrink({ kind: 'done', result });
    } catch (e) {
      setShrink({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, [prepare, c.input]);

  const cancelShrink = () => {
    cancelled.current = true;
  };

  const loadInput = (tc: string) => {
    c.setInput(tc);
    void c.startTrace(tc);
  };

  const copyInput = async (tc: string) => {
    try {
      await navigator.clipboard.writeText(tc);
      setNotice("Copied. In LeetCode open Testcase → Source (bottom left), paste it, and click Run to get LeetCode's expected output.");
    } catch {
      setNotice("Couldn't copy (the panel needs focus). Select the text and copy it.");
    }
  };

  const addMarker = (step: number, frame: Frame, name: string, expected: string) => {
    setMarkers((ms) => [...ms, { id: `${step}:${frame.frameId}:${name}:${Date.now()}`, step, frameId: frame.frameId, func: frame.func, name, expected }]);
    setMarkerCheck(null);
  };
  const removeMarker = (id: string) => {
    setMarkers((ms) => ms.filter((m) => m.id !== id));
    setMarkerCheck(null);
  };
  const findMismatch = (): MarkerResult | null => {
    const r = c.trace ? firstMismatch(c.trace.steps, markers) : null;
    setMarkerCheck(r ?? 'all_ok');
    return r;
  };

  const checkInvariants = async () => {
    const exprs = invariants.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    if (exprs.length === 0) return setInvariantCheck({ ok: false, error: 'Write one Python expression per line, e.g. l <= r' });
    setInvariantCheck('running');
    setInvariantCheck(await c.client.checkInvariants(exprs));
  };

  return {
    reference, setReference, unordered, setUnordered,
    compare, runCompare, shrink, runShrink, cancelShrink,
    loadInput, copyInput, notice, clearNotice: () => setNotice(null),
    markers, addMarker, removeMarker, markerCheck, findMismatch,
    invariants, setInvariants, invariantCheck, checkInvariants,
  };
}
