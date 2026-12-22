import type { Language } from '../shared/trace';

// Monaco language ids seen on LeetCode -> our tracer language. LeetCode uses its own
// ids (e.g. "python3" for Python3), so map them here rather than comparing raw strings.
const MAP: Record<string, Language> = {
  python: 'python',
  python3: 'python',
  javascript: 'javascript',
  typescript: 'javascript',
  java: 'java',
  cpp: 'cpp',
  'c++': 'cpp',
};

export function toTraceLanguage(monacoId: string | null | undefined): Language | null {
  return monacoId ? (MAP[monacoId.toLowerCase()] ?? null) : null;
}
