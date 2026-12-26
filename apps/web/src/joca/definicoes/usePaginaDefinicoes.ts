import { useMatches, useRouterState } from "@tanstack/react-router";

import { readSettingsLocation } from "./rotas";

/**
 * The settings page on screen. While a navigation loads, the outlet still shows the previous
 * page, so the hash comes from the last address that finished loading.
 */
export function useRenderedSettingsLocation() {
  const pathname = useMatches({ select: (matches) => matches.at(-1)?.pathname ?? "" });
  const hash = useRouterState({
    select: ({ location, resolvedLocation }) =>
      location.pathname.replace(/\/+$/, "") === pathname.replace(/\/+$/, "")
        ? location.hash
        : (resolvedLocation?.hash ?? ""),
  });
  return { pathname, location: readSettingsLocation(pathname, hash) };
}
