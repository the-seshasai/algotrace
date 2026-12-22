import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseJudge, splitCases, type RawJudge } from '../src/leetcode/judge';
import { watchJudge } from '../src/leetcode/netwatch';
import { root } from './helpers/tracer';

// Real responses captured on leetcode.com (Two Sum, Python3), ids replaced.
const fx = (name: string) =>
  JSON.parse(readFileSync(join(root, 'tests', 'fixtures', 'judge', `${name}.json`), 'utf8')) as Record<string, unknown>;
const RUN_INPUT = '[2,7,11,15]\n9\n[3,2,4]\n6\n[3,3]\n6';
const run = (name: string, check = fx(name)): RawJudge => ({ source: 'run', dataInput: RUN_INPUT, check });
const submit = (name: string): RawJudge => ({ source: 'submit', check: fx(name) });

describe('splitCases', () => {
  it('groups lines by parameter count', () => {
    expect(splitCases(RUN_INPUT, 2)).toEqual(['[2,7,11,15]\n9', '[3,2,4]\n6', '[3,3]\n6']);
    expect(splitCases('[1,2]\n', 1)).toEqual(['[1,2]']);
    expect(splitCases('a\nb\nc', 2)).toEqual(['a\nb']); // incomplete trailing case dropped
    expect(splitCases('x', 0)).toEqual([]);
  });
});

describe('parseJudge: Run (real fixtures)', () => {
  it('wrong answer: status_msg says "Accepted" but compare_result shows failures', () => {
    const r = parseJudge(run('run_wrong_answer'), 2);
    expect(r).toMatchObject({
      source: 'run',
      verdict: 'Wrong Answer',
      ok: false,
      failingIndex: 0,
      failingInput: '[2,7,11,15]\n9',
      output: '[0,2]',
      expected: '[0,1]',
      traceable: true,
    });
    expect(r.cases.map((c) => c.passed)).toEqual([false, false, false]);
    expect(r.cases[1]).toMatchObject({ input: '[3,2,4]\n6', output: '[1,3]', expected: '[1,2]' });
  });

  it('wrong answer on a later case picks the first failing one', () => {
    const r = parseJudge(run('x', { ...fx('run_wrong_answer'), compare_result: '101' }), 2);
    expect(r.failingIndex).toBe(1);
    expect(r.failingInput).toBe('[3,2,4]\n6');
    expect(r.cases.map((c) => c.passed)).toEqual([true, false, true]);
  });

  it('all cases correct -> Accepted', () => {
    const r = parseJudge(run('x', { ...fx('run_wrong_answer'), compare_result: '111', correct_answer: true }), 2);
    expect(r).toMatchObject({ verdict: 'Accepted', ok: true, traceable: false, failingIndex: null });
  });

  it('runtime error: error text and a guessed case with a note', () => {
    const r = parseJudge(run('run_runtime_error'), 2);
    expect(r).toMatchObject({ verdict: 'Runtime Error', failingIndex: 0, traceable: true });
    expect(r.error).toBe('Line 5: ZeroDivisionError: division by zero');
    expect(r.note).toContain("doesn't say which case crashed");
  });

  it('TLE: no per-case data, traces case 1', () => {
    const r = parseJudge(run('run_tle'), 2);
    expect(r).toMatchObject({ verdict: 'Time Limit Exceeded', failingIndex: 0, failingInput: '[2,7,11,15]\n9', traceable: true });
    expect(r.note).toContain('timed out');
  });

  it('compile error-like statuses are shown but not traced', () => {
    const r = parseJudge(run('x', { status_code: 20, status_msg: 'Compile Error', compile_error: 'Line 3: SyntaxError', state: 'SUCCESS' }), 2);
    expect(r).toMatchObject({ verdict: 'Compile Error', traceable: false, error: 'Line 3: SyntaxError' });
  });
});

describe('parseJudge: Submit (real fixtures)', () => {
  it('wrong answer gives the failing input, output and expected', () => {
    expect(parseJudge(submit('submit_wrong_answer'), 2)).toMatchObject({
      source: 'submit',
      verdict: 'Wrong Answer',
      ok: false,
      failingIndex: 0,
      failingInput: '[2,7,11,15]\n9',
      output: '[0,2]',
      expected: '[0,1]',
      traceable: true,
    });
  });

  it('TLE gives the last test case', () => {
    const r = parseJudge(submit('submit_tle'), 2);
    expect(r).toMatchObject({ verdict: 'Time Limit Exceeded', failingInput: '[2,7,11,15]\n9', traceable: true });
    expect(r.output).toBeUndefined(); // code_output was ""
  });

  it('accepted', () => {
    const r = parseJudge({ source: 'submit', check: { status_code: 10, status_msg: 'Accepted', state: 'SUCCESS' } }, 2);
    expect(r).toMatchObject({ verdict: 'Accepted', ok: true, traceable: false });
  });
});

describe('watchJudge (fetch observer)', () => {
  const requests = JSON.parse(readFileSync(join(root, 'tests', 'fixtures', 'judge', 'requests.json'), 'utf8'));
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

  function fakeSite(checks: Record<string, unknown>[]) {
    let poll = 0;
    const target = {
      fetch: async (input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => {
        const url = String(input);
        if (url.includes('interpret_solution')) return json(requests.run_response);
        if (url.includes('/submit/')) return json(requests.submit_response);
        if (url.includes('/check/')) return json(checks[Math.min(poll++, checks.length - 1)]);
        return json({});
      },
    };
    return target;
  }
  const settle = () => new Promise((r) => setTimeout(r, 20));

  it('pairs a Run with its data_input and reports only the final check, once', async () => {
    const final = fx('run_wrong_answer');
    const site = fakeSite([{ state: 'PENDING' }, { state: 'STARTED' }, final, final]);
    const seen: RawJudge[] = [];
    const unwrap = watchJudge((r) => seen.push(r), site);
    const id = requests.run_response.interpret_id;
    await site.fetch('/problems/two-sum/interpret_solution/', {
      method: 'POST',
      body: JSON.stringify({ lang: 'python3', data_input: RUN_INPUT, typed_code: 'x' }),
    });
    for (let i = 0; i < 4; i++) await site.fetch(`/submissions/detail/${id}/check/`);
    await settle();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ source: 'run', dataInput: RUN_INPUT });
    expect(seen[0]!.check.compare_result).toBe('000');
    unwrap();
  });

  it('reports a Submit and leaves other requests alone', async () => {
    const site = fakeSite([{ state: 'PENDING' }, fx('submit_wrong_answer')]);
    const seen: RawJudge[] = [];
    const unwrap = watchJudge((r) => seen.push(r), site);
    await site.fetch('/graphql/', { method: 'POST', body: '{}' });
    await site.fetch('/problems/two-sum/submit/', { method: 'POST', body: '{}' });
    await site.fetch('/submissions/detail/1000000001/check/');
    await site.fetch('/submissions/detail/1000000001/check/');
    await settle();
    expect(seen).toHaveLength(1);
    expect(seen[0]!.source).toBe('submit');
    expect(parseJudge(seen[0]!, 2).verdict).toBe('Wrong Answer');
    unwrap();
  });

  it('handles the v2 check URL that Submit uses (real 4Sum response)', async () => {
    const site = fakeSite([{ state: 'PENDING' }, { state: 'RUNNING_TESTS' }, fx('submit_wrong_answer_v2')]);
    const seen: RawJudge[] = [];
    const unwrap = watchJudge((r) => seen.push(r), site);
    await site.fetch('/problems/4sum/submit/', { method: 'POST', body: '{}' });
    for (let i = 0; i < 4; i++) await site.fetch('https://leetcode.com/submissions/detail/1000000001/v2/check/');
    await settle();
    expect(seen).toHaveLength(1);
    expect(parseJudge(seen[0]!, 2)).toMatchObject({
      source: 'submit',
      verdict: 'Wrong Answer',
      failingInput: '[0,0,0,5,-3,-4,1]\n-6',
      output: '[[-4,-3,0,1],[-4,-3,0,1]]',
      expected: '[[-4,-3,0,1]]',
      traceable: true,
    });
    unwrap();
  });

  it('never breaks the page when a response is not JSON', async () => {
    const target = { fetch: async (_i: RequestInfo | URL, _o?: RequestInit) => new Response('<html>oops</html>') };
    const unwrap = watchJudge(() => {}, target);
    const res = await target.fetch('/submissions/detail/abc/check/');
    expect(await res.text()).toBe('<html>oops</html>');
    await settle();
    unwrap();
  });
});
