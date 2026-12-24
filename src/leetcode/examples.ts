// Best-effort extraction of expected outputs from the problem description HTML.
// LeetCode doesn't expose example outputs in metaData, so we read "Output:" lines.

const ENTITIES: Record<string, string> = {
  '&quot;': '"',
  '&#34;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&lt;': '<',
  '&gt;': '>',
  '&nbsp;': ' ',
  '&amp;': '&', // last
};

function decode(s: string): string {
  let out = s;
  for (const [k, v] of Object.entries(ENTITIES)) out = out.split(k).join(v);
  return out;
}

function descriptionText(contentHtml: string): string {
  return decode(
    contentHtml
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|pre|li)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  );
}

export function extractExpectedOutputs(contentHtml: string | null | undefined): string[] {
  return extractExamples(contentHtml).map((e) => e.output);
}

export interface DescribedExample {
  input: string; // as written, e.g. "nums = [2,7,11,15], target = 9"
  output: string;
}

/**
 * The examples as written in the description, in description order.
 * NOTE: this order can differ from exampleTestcaseList (Count and Say lists
 * ["1","4"] while its description shows n = 4 first), so never pair by index.
 */
export function extractExamples(contentHtml: string | null | undefined): DescribedExample[] {
  if (!contentHtml) return [];
  const text = descriptionText(contentHtml);
  const out: DescribedExample[] = [];
  let input: string | null = null;
  for (const m of text.matchAll(/(Input|Output):\s*([^\n]+)/g)) {
    if (m[1] === 'Input') input = m[2]!.trim();
    else if (input !== null) {
      out.push({ input, output: m[2]!.trim() });
      input = null;
    }
  }
  // Design problems: "Input" and "Output" on their own lines, the input being two lines
  // (operations, then arguments). Seen on 355 Design Twitter and 146 LRU Cache.
  for (const m of text.matchAll(/(?:^|\n)\s*Input\s*\n\s*(\[[^\n]*\])\s*\n\s*(\[[^\n]*\])\s*\n\s*Output\s*\n\s*(\[[^\n]*\])/g)) {
    out.push({ input: `${m[1]!.trim()}\n${m[2]!.trim()}`, output: m[3]!.trim() });
  }
  return out;
}

/** One test-case line, normalised so "[1, 2]" and "[1,2]" compare equal. */
function normLine(line: string): string {
  const t = line.trim();
  try {
    return JSON.stringify(JSON.parse(t));
  } catch {
    return t.replace(/\s+/g, '');
  }
}

export function normTestcase(testcase: string): string {
  return testcase
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map(normLine)
    .join('\n');
}

/** "nums = [2,7,11,15], target = 9" -> "[2,7,11,15]\n9" using the parameter names. */
export function describedInputToTestcase(input: string, paramNames: string[]): string | null {
  if (paramNames.length === 0) return null;
  const starts: { name: string; at: number; valueAt: number }[] = [];
  let from = 0;
  for (const name of paramNames) {
    const re = new RegExp(`(^|[\\s,])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=\\s*`, 'g');
    re.lastIndex = from;
    const m = re.exec(input);
    if (!m) {
      // A single unnamed value ("Input: [1,2,3]") is fine for one parameter.
      return paramNames.length === 1 && starts.length === 0 ? input.trim() : null;
    }
    starts.push({ name, at: m.index + m[1]!.length, valueAt: m.index + m[0].length });
    from = m.index + m[0].length;
  }
  const values = starts.map((s, i) => {
    const end = i + 1 < starts.length ? starts[i + 1]!.at : input.length;
    return input.slice(s.valueAt, end).trim().replace(/,$/, '').trim();
  });
  return values.join('\n');
}

/** Expected output for a test case, if it is one of the described examples. */
export function expectedFor(examples: DescribedExample[], paramNames: string[], testcase: string): string | undefined {
  const key = normTestcase(testcase);
  for (const ex of examples) {
    const tc = describedInputToTestcase(ex.input, paramNames);
    if (tc !== null && normTestcase(tc) === key) return ex.output;
    if (ex.input.includes('\n') && normTestcase(ex.input) === key) return ex.output; // design: input is the test case itself
  }
  return undefined;
}

/** "You may return the answer in any order." — answers can be compared unordered. */
export function describesAnyOrder(contentHtml: string | null | undefined): boolean {
  return !!contentHtml && /\bin any order\b/i.test(descriptionText(contentHtml));
}
