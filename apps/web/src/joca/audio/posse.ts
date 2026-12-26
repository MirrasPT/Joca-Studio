/** Marks what this window is looking after. The mark goes with the page, however that page ends. */
export function own(name: string): () => void {
  let release: (() => void) | undefined;
  let released = false;
  void navigator.locks
    ?.request(name, () =>
      released ? undefined : new Promise<void>((resolve) => (release = resolve)),
    )
    .catch(() => undefined);
  return () => {
    released = true;
    release?.();
  };
}

export async function isOwned(name: string): Promise<boolean> {
  const { held = [] } = (await navigator.locks?.query()) ?? {};
  return held.some((lock) => lock.name === name);
}
