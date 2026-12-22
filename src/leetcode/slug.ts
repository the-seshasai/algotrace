/** "/problems/two-sum/description/" -> "two-sum" */
export function slugFromPath(pathname: string): string | null {
  const m = /^\/problems\/([^/]+)/.exec(pathname);
  return m?.[1] ?? null;
}
