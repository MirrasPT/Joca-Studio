/** Object spread keeps the last of two equal keys, so registries check before they spread. */
export function assertUniqueJocaKeys(kind: string, keys: Iterable<string>): void {
  const seen = new Set<string>();
  for (const key of keys) {
    if (seen.has(key)) throw new Error(`Two areas register the ${kind} "${key}".`);
    seen.add(key);
  }
}
