// Shape of LeetCode's questionData.metaData (a JSON string in the GraphQL response).

export interface MetaParam {
  name: string;
  type: string; // e.g. "integer[]", "ListNode", "list<list<integer>>"
}

export interface ProblemMeta {
  name?: string; // method name on Solution
  params?: MetaParam[];
  return?: { type: string };
  classname?: string; // present for design problems
  systemdesign?: boolean;
  manual?: boolean;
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
