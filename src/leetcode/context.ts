// Gathers everything the side panel needs from the page. MAIN world only.

import type { PageContext } from '../shared/messages';
import { fetchProblem } from './graphql';
import { readEditor } from './monaco';
import { slugFromPath } from './slug';

export async function readPageContext(): Promise<PageContext> {
  const errors: string[] = [];
  const editor = readEditor();
  if (editor.error) errors.push(editor.error);

  let problem: PageContext['problem'] = null;
  const slug = slugFromPath(location.pathname);
  if (!slug) {
    errors.push('This is not a LeetCode problem page (URL has no /problems/<slug>).');
  } else {
    try {
      problem = await fetchProblem(slug);
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  return { code: editor.code, language: editor.language, problem, errors };
}
