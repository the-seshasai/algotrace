// Shape of LeetCode's questionData.metaData (a JSON string in the GraphQL response).

export interface MetaParam {
  name: string;
  type: string; // e.g. "integer[]", "ListNode", "list<list<integer>>"
}

export interface MetaMethod {
  name: string;
  params: MetaParam[];
  return?: { type: string };
}

export interface ProblemMeta {
  name?: string; // method name on Solution
  params?: MetaParam[]; // design problems may carry meaningless top-level params (LRU Cache: [inputs, inputs])
  return?: { type: string };
  classname?: string; // present for design problems
  systemdesign?: boolean;
  manual?: boolean;
  // Design problems (confirmed on 355 Design Twitter and 146 LRU Cache, 2026-12-24):
  //   { classname, constructor: { params }, methods: [{ name, params, return }], systemdesign: true }
  // Read `constructor` only through designCtorParams: every JS object inherits one.
  constructor?: unknown;
  methods?: MetaMethod[];
}

/** A "design" problem: build a class, then call a sequence of its methods. */
export function isDesign(meta: ProblemMeta | null | undefined): meta is ProblemMeta & { classname: string; methods: MetaMethod[] } {
  return !!meta && typeof meta.classname === 'string' && Array.isArray(meta.methods);
}

/** The design class constructor's parameters ([] if none). */
export function designCtorParams(meta: ProblemMeta): MetaParam[] {
  if (!Object.prototype.hasOwnProperty.call(meta, 'constructor')) return [];
  const c = meta.constructor as { params?: MetaParam[] } | null;
  return Array.isArray(c?.params) ? c.params : [];
}

export interface ProblemInfo {
  titleSlug: string;
  title: string;
  meta: ProblemMeta | null;
  exampleTestcases: string[]; // each: params joined by "\n"
  examples: { input: string; output: string }[]; // as written in the description (order may differ from exampleTestcases)
  constraintItems: string[];
  anyOrder: boolean; // description says the answer may be in any order // the Constraints list as text (<sup> written as ^)
}
