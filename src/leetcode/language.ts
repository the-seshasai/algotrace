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

/** The tracer to use for a piece of code, and whether it is TypeScript (types get stripped). */
export interface CodeLang {
  language: 'python' | 'javascript' | 'cpp';
  typescript: boolean;
  /** cpp tracer only: the code is C. */
  c?: boolean;
}

/** From the editor's Monaco language id. null: not a language AlgoTrace can trace. */
export function editorCodeLang(monacoId: string | null | undefined): CodeLang | null {
  const id = monacoId?.toLowerCase();
  if (id === 'python' || id === 'python3') return { language: 'python', typescript: false };
  if (id === 'javascript') return { language: 'javascript', typescript: false };
  if (id === 'typescript') return { language: 'javascript', typescript: true };
  if (id === 'cpp' || id === 'c++') return { language: 'cpp', typescript: false };
  if (id === 'c') return { language: 'cpp', typescript: false, c: true };
  return null;
}

/** Best guess for pasted code (the Check tab's reference solution). */
export function guessCodeLang(src: string): CodeLang {
  // C: functions and structs only, LeetCode's C conventions (returnSize, struct ListNode*, malloc).
  if (!/\bclass\s+\w+|\bdef\s|\bfunction\b|=>|\bpublic\s*:|std::|\bvector\s*</.test(src) && /\breturnSize\b|\bstruct\s+\w+\s*\*|\bmalloc\s*\(|^\s*(int|bool|char|double|long|void)\s*\**\s*\w+\s*\([^)]*\)\s*\{/m.test(src)) {
    return { language: 'cpp', typescript: false, c: true };
  }
  if (/#include\s*<|\b(vector|unordered_map|string)\s*<|\bpublic\s*:|->\s*\w+\s*[;)]|\bnullptr\b/.test(src) && !/\bdef\s|\bfunction\b|=>/.test(src)) {
    return { language: 'cpp', typescript: false };
  }
  if (/^\s*(class\s+\w+\s*(\([^)]*\))?\s*:|def\s+\w+\s*\()/m.test(src)) return { language: 'python', typescript: false };
  const ts = /\binterface\s+\w+|\)\s*:\s*[\w<[\]|]+\s*\{|\w+\s*:\s*(number|string|boolean|void|any|unknown)\b|\b(private|public|readonly)\s+\w+/.test(src);
  return { language: 'javascript', typescript: ts };
}

export const SUPPORTED_LANGUAGES = 'Python3, JavaScript, TypeScript, C++ and C';
