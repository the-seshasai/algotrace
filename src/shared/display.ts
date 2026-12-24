// Which language's spelling the UI uses for values: None/True (Python) or null/true (JavaScript).
// Set by the panel from the current trace; read by the pure formatters.
import type { Language } from './trace';

let lang: Language = 'python';

export function setDisplayLanguage(l: Language | undefined): void {
  lang = l ?? 'python';
}

export function displayLanguage(): Language {
  return lang;
}

/** null/true spelling (JavaScript, and C++ as LeetCode prints its output) instead of None/True. */
export const isJsDisplay = (): boolean => lang === 'javascript' || lang === 'cpp';
