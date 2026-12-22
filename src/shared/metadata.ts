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
  expectedOutputs: string[]; // best-effort, from the description; may be empty
  constraintItems: string[]; // the Constraints list as text (<sup> written as ^)
}
