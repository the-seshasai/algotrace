// Controller: holds problem, code, inputs, last trace. No tracing logic here.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toCallArgs } from '../input/manual';
import { parseTestcase } from '../input/parse';
import { toTraceLanguage } from '../leetcode/language';
import type { PageContext } from '../shared/messages';
import type { Trace } from '../shared/trace';
import { TracerClient } from '../tracer/client';
import { getPageContext } from './pageClient';

export type RunState =
  | { kind: 'idle' }
  | { kind: 'loading_page' }
  | { kind: 'running' }
  | { kind: 'error'; message: string };

export function useController() {
  const client = useMemo(() => new TracerClient(), []);
  const [pyStatus, setPyStatus] = useState<{ ok: boolean | null; info: string }>({
    ok: null,
    info: 'Loading Python…',
  });
  const [ctx, setCtx] = useState<PageContext | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [exampleIdx, setExampleIdx] = useState(0);
  const [input, setInput] = useState('');
  const [run, setRun] = useState<RunState>({ kind: 'idle' });
  const [trace, setTrace] = useState<Trace | null>(null);
  const [tracedCode, setTracedCode] = useState('');
  const [runMs, setRunMs] = useState<number | null>(null);
  const [step, setStep] = useState(0);
  const lastSlug = useRef<string | null>(null);

  useEffect(() => {
    client.onReady((ok, info) => setPyStatus({ ok, info }));
    client.warmUp();
    return () => client.kill();
  }, [client]);

  const refresh = useCallback(async (): Promise<PageContext | null> => {
    setRun({ kind: 'loading_page' });
    const res = await getPageContext();
    setRun({ kind: 'idle' });
    if (!res.ok) {
      setPageError(res.error);
      return null;
    }
    setPageError(null);
    setCtx(res.context);
    const slug = res.context.problem?.titleSlug ?? null;
    if (slug !== lastSlug.current) {
      // New problem: reset input to its first example.
      lastSlug.current = slug;
      setExampleIdx(0);
      setInput(res.context.problem?.exampleTestcases[0] ?? '');
      setTrace(null);
    }
    return res.context;
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const chooseExample = useCallback(
    (i: number) => {
      setExampleIdx(i);
      setInput(ctx?.problem?.exampleTestcases[i] ?? '');
    },
    [ctx],
  );

  const startTrace = useCallback(async () => {
    const c = await refresh(); // always trace the code currently in the editor
    if (!c) return;
    if (!c.code) return setRun({ kind: 'error', message: c.errors.join(' ') || 'No code found.' });
    if (c.language && toTraceLanguage(c.language) !== 'python') {
      return setRun({
        kind: 'error',
        message: `Only Python is supported for now (editor language: ${c.language}). Switch to Python3.`,
      });
    }
    const meta = c.problem?.meta;
    if (!meta?.name || !meta.params) {
      return setRun({
        kind: 'error',
        message: meta?.classname
          ? 'Design problems (class with several methods) are not supported yet.'
          : 'Problem metadata is missing; cannot tell which method to call.',
      });
    }
    const parsed = parseTestcase(meta.params, input);
    if (!parsed.ok) return setRun({ kind: 'error', message: parsed.error });

    setRun({ kind: 'running' });
    const out = await client.run({ code: c.code, methodName: meta.name, args: toCallArgs(meta, parsed.value) });
    if (!out.ok) return setRun({ kind: 'error', message: out.error });
    setTrace(out.trace);
    setTracedCode(c.code);
    setRunMs(out.ms);
    setStep(0);
    setRun({ kind: 'idle' });
  }, [client, input, refresh]);

  const stop = useCallback(() => client.kill(), [client]);

  const expected = ctx?.problem?.expectedOutputs[exampleIdx];
  const inputIsExample = input === (ctx?.problem?.exampleTestcases[exampleIdx] ?? null);

  return {
    pyStatus,
    ctx,
    pageError,
    exampleIdx,
    chooseExample,
    input,
    setInput,
    run,
    trace,
    tracedCode,
    runMs,
    step,
    setStep,
    startTrace,
    stop,
    refresh,
    expected: inputIsExample ? expected : undefined,
  };
}
