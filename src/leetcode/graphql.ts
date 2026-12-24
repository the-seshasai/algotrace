// Problem metadata via LeetCode's GraphQL endpoint. Runs in the page's MAIN world
// (same origin, so cookies apply). Called only when the user clicks Trace/Refresh,
// and cached per slug.

import type { ProblemInfo, ProblemMeta } from '../shared/metadata';
import { constraintItems } from './constraints';
import { describesAnyOrder, extractExamples } from './examples';

const QUERY = `query questionData($titleSlug: String!) {
  question(titleSlug: $titleSlug) {
    title
    titleSlug
    content
    metaData
    exampleTestcaseList
    sampleTestCase
  }
}`;

interface RawQuestion {
  title?: string;
  titleSlug?: string;
  content?: string | null;
  metaData?: string | null;
  exampleTestcaseList?: string[] | null;
  sampleTestCase?: string | null;
}

const cache = new Map<string, ProblemInfo>();

function csrfToken(): string | null {
  const m = /(?:^|;\s*)csrftoken=([^;]+)/.exec(document.cookie);
  return m?.[1] ? decodeURIComponent(m[1]) : null;
}

function parseMeta(raw: string | null | undefined): ProblemMeta | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ProblemMeta;
  } catch {
    console.warn('[AlgoTrace] could not parse metaData:', raw);
    return null;
  }
}

export async function fetchProblem(slug: string): Promise<ProblemInfo> {
  const hit = cache.get(slug);
  if (hit) return hit;

  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const token = csrfToken();
  if (token) headers['x-csrftoken'] = token;

  const res = await fetch('/graphql/', {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify({ operationName: 'questionData', query: QUERY, variables: { titleSlug: slug } }),
  });
  const body: unknown = await res.json().catch(() => null);
  const q = (body as { data?: { question?: RawQuestion | null } } | null)?.data?.question;
  if (!res.ok || !q) {
    console.warn('[AlgoTrace] unexpected GraphQL response', res.status, body);
    throw new Error(`LeetCode GraphQL returned ${res.status}; see the page console for "[AlgoTrace]" logs.`);
  }

  const examples = q.exampleTestcaseList?.length
    ? q.exampleTestcaseList
    : q.sampleTestCase
      ? [q.sampleTestCase]
      : [];
  const info: ProblemInfo = {
    titleSlug: q.titleSlug ?? slug,
    title: q.title ?? slug,
    meta: parseMeta(q.metaData),
    exampleTestcases: examples,
    examples: extractExamples(q.content),
    constraintItems: constraintItems(q.content),
    anyOrder: describesAnyOrder(q.content),
  };
  cache.set(slug, info);
  return info;
}
