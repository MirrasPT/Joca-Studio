/** Starts an area with the app and returns how to stop it, if anything stays on. */
export type JocaStart = () => (() => void) | undefined;

/** One area that fails to start does not keep the others, or the app, from starting. */
export function startJocaAreas(
  areas: Readonly<Record<string, JocaStart>>,
  onError: (area: string, error: unknown) => void,
): () => void {
  const stops: Array<() => void> = [];
  for (const [area, start] of Object.entries(areas)) {
    try {
      const stop = start();
      if (stop) stops.push(stop);
    } catch (error) {
      onError(area, error);
    }
  }
  return () => {
    for (const stop of stops.splice(0).reverse()) stop();
  };
}
