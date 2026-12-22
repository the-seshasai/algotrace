// Turns LeetCode's Run/Submit "check" responses into a JudgeResult. Pure.
// Field names come from real responses captured 2026-12-22; see tests/fixtures/judge/.
//
//   status_code 10 Accepted · 11 Wrong Answer · 14 Time Limit Exceeded · 15 Runtime Error
//   Run: status_msg says "Accepted" even for wrong answers; the truth is in
//        correct_answer / compare_result ("101" = case 2 failed). Inputs are in the
//        Run request's data_input, not in the response.
//   Submit: last_testcase / code_output / expected_output describe the failing case.

/** What the page bridge forwards: the raw final check plus the Run's inputs. */
export interface RawJudge {
  source: 'run' | 'submit';
  dataInput?: string; // Run only: data_input from the interpret_solution request
  check: Record<string, unknown>;
}

export interface JudgeCase {
  input: string;
  output?: string;
  expected?: string;
  passed?: boolean;
}

export interface JudgeResult {
  source: 'run' | 'submit';
  verdict: string;
  ok: boolean;
  cases: JudgeCase[]; // Run: every case; Submit: the failing case only
  failingIndex: number | null;
  failingInput: string | null;
  output?: string;
  expected?: string;
  error?: string;
  note?: string;
  /** true when there is an input worth tracing (WA, RE, TLE) */
  traceable: boolean;
}

const VERDICTS: Record<number, string> = {
  10: 'Accepted',
  11: 'Wrong Answer',
  12: 'Memory Limit Exceeded',
  13: 'Output Limit Exceeded',
  14: 'Time Limit Exceeded',
  15: 'Runtime Error',
  20: 'Compile Error',
};
const TRACEABLE = new Set([11, 14, 15]);

/** "[2,7]\n9\n[3,3]\n6" with 2 params -> ["[2,7]\n9", "[3,3]\n6"] */
export function splitCases(dataInput: string, paramCount: number): string[] {
  const lines = dataInput.split('\n');
  while (lines.length && lines.at(-1) === '') lines.pop();
  if (paramCount <= 0) return [];
  const cases: string[] = [];
  for (let i = 0; i + paramCount <= lines.length; i += paramCount) cases.push(lines.slice(i, i + paramCount).join('\n'));
  return cases;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

function errorText(c: Record<string, unknown>): string | undefined {
  return str(c.runtime_error) ?? str(c.compile_error) ?? str(c.full_compile_error);
}

function parseRun(raw: RawJudge, paramCount: number): JudgeResult {
  const c = raw.check;
  const code = Number(c.status_code);
  const inputs = raw.dataInput ? splitCases(raw.dataInput, paramCount) : [];
  const outputs = strArr(c.code_answer);
  const expecteds = strArr(c.expected_code_answer);
  const compare = str(c.compare_result) ?? '';
  const cases: JudgeCase[] = inputs.map((input, i) => ({
    input,
    output: outputs[i],
    expected: expecteds[i],
    passed: compare[i] === undefined ? undefined : compare[i] === '1',
  }));
  const pick = (i: number | null, extra: Partial<JudgeResult>): JudgeResult => ({
    source: 'run',
    verdict: VERDICTS[code] ?? str(c.status_msg) ?? 'Unknown',
    ok: false,
    cases,
    failingIndex: i,
    failingInput: i === null ? null : (cases[i]?.input ?? null),
    output: i === null ? undefined : cases[i]?.output,
    expected: i === null ? undefined : cases[i]?.expected,
    traceable: i !== null && cases[i] !== undefined,
    ...extra,
  });

  if (code === 10) {
    const failed = compare.indexOf('0');
    if (c.correct_answer === true || (failed < 0 && compare.length > 0)) {
      return pick(null, { verdict: 'Accepted', ok: true });
    }
    return pick(failed < 0 ? 0 : failed, { verdict: 'Wrong Answer' });
  }
  if (code === 15) {
    // LeetCode doesn't say which case crashed; the cases before it produced answers.
    const i = Math.min(outputs.length, Math.max(0, cases.length - 1));
    return pick(i, {
      error: errorText(c),
      note: cases.length > 1 ? `LeetCode doesn't say which case crashed; guessing case ${i + 1}.` : undefined,
    });
  }
  if (code === 14) {
    return pick(0, {
      note: cases.length > 1 ? "LeetCode doesn't say which case timed out; tracing case 1." : undefined,
    });
  }
  return pick(null, { error: errorText(c) });
}

function parseSubmit(raw: RawJudge): JudgeResult {
  const c = raw.check;
  const code = Number(c.status_code);
  const input = str(c.last_testcase) ?? str(c.input) ?? null;
  const output = str(c.code_output);
  const expected = str(c.expected_output);
  const ok = code === 10;
  const traceable = TRACEABLE.has(code) && !!input;
  return {
    source: 'submit',
    verdict: VERDICTS[code] ?? str(c.status_msg) ?? 'Unknown',
    ok,
    cases: input ? [{ input, output, expected, passed: false }] : [],
    failingIndex: traceable ? 0 : null,
    failingInput: traceable ? input : null,
    output: output || undefined,
    expected,
    error: errorText(c),
    traceable,
  };
}

export function parseJudge(raw: RawJudge, paramCount: number): JudgeResult {
  return raw.source === 'run' ? parseRun(raw, paramCount) : parseSubmit(raw);
}
