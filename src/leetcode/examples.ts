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

export function extractExpectedOutputs(contentHtml: string | null | undefined): string[] {
  if (!contentHtml) return [];
  const text = decode(
    contentHtml
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|pre|li)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  );
  const outs: string[] = [];
  for (const m of text.matchAll(/Output:\s*([^\n]+)/g)) {
    if (m[1]) outs.push(m[1].trim());
  }
  return outs;
}
