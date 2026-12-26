import { useRenderedSettingsLocation } from "../../joca/definicoes/usePaginaDefinicoes";

// The page inside the group that is on screen, not the group's own address.
export function useRenderedSettingsPathname(): string {
  const { pathname, location } = useRenderedSettingsLocation();
  return location?.page ?? pathname;
}
