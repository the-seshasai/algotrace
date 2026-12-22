// Reads the solution code from LeetCode's Monaco editor. Runs in the page's MAIN world.

interface MonacoModel {
  getValue(): string;
  getLanguageId?(): string;
  uri?: { toString(): string };
}
interface MonacoEditor {
  getModel(): MonacoModel | null;
}
interface MonacoGlobal {
  editor: {
    getModels(): MonacoModel[];
    getEditors?(): MonacoEditor[];
  };
}

const CODE_LANGS = new Set(['python', 'python3', 'javascript', 'typescript', 'java', 'cpp', 'c++', 'c']);

function getMonaco(): MonacoGlobal | null {
  const m = (window as unknown as { monaco?: MonacoGlobal }).monaco;
  return m?.editor ? m : null;
}

function pickModel(monaco: MonacoGlobal): MonacoModel | null {
  // Prefer the model attached to an editor whose language is a programming language;
  // the testcase box is also a Monaco model, so getModels()[0] may be the wrong one.
  const editorModels = (monaco.editor.getEditors?.() ?? [])
    .map((e) => e.getModel())
    .filter((m): m is MonacoModel => !!m);
  const all = [...editorModels, ...monaco.editor.getModels()];
  return all.find((m) => CODE_LANGS.has(m.getLanguageId?.() ?? '')) ?? all[0] ?? null;
}

export interface EditorRead {
  code: string | null;
  language: string | null;
  error?: string;
}

export function readEditor(): EditorRead {
  const monaco = getMonaco();
  if (!monaco) {
    return { code: null, language: null, error: 'Could not find the code editor (window.monaco is missing).' };
  }
  const model = pickModel(monaco);
  if (!model) return { code: null, language: null, error: 'The code editor has no content yet.' };
  return { code: model.getValue(), language: model.getLanguageId?.() ?? null };
}
