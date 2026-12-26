import type { PreviewSessionSnapshot } from "@t3tools/contracts";
import { isLoopbackHost } from "@t3tools/shared/preview";
import { mSource, msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export function latestBrowserTab(tabs: ReadonlyArray<PreviewSessionSnapshot>) {
  return tabs.reduce<PreviewSessionSnapshot | null>(
    (latest, tab) => (latest === null || tab.updatedAt > latest.updatedAt ? tab : latest),
    null,
  );
}

export function browserTabUrl(tab: PreviewSessionSnapshot) {
  return tab.navStatus._tag === "Idle" ? "" : tab.navStatus.url;
}

export function browserTabTitle(tab: PreviewSessionSnapshot, resolve: MessageResolver = mSource) {
  if (tab.navStatus._tag === "Idle") return resolve(msg("New tab"));
  if (tab.navStatus.title.trim()) return tab.navStatus.title;
  try {
    return new URL(tab.navStatus.url).host || tab.navStatus.url;
  } catch {
    return tab.navStatus.url;
  }
}

/** The tab's URL for this device's tunnelled webview, when it is one of the environment's loopback pages. */
export function loopbackUrlForDevice(value: string): string | null {
  try {
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol)) return null;
    // The unspecified address would name this device's own interfaces, so use localhost instead.
    if (url.hostname === "0.0.0.0" || url.hostname === "[::]") url.hostname = "localhost";
    if (!isLoopbackHost(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

// JOCA: M-PREVIEW — every http(s) page opens on this device (owner, 30 Nov: «localhost ou um site
// real»); only one of the environment's loopback pages needs its tunnel.
/** The address this device loads for `tab`, or null when only the streamed view can show it. */
export function browserTabDeviceUrl(
  tab: PreviewSessionSnapshot,
  tunnelOff: boolean,
): string | null {
  const address = browserTabUrl(tab);
  const loopback = loopbackUrlForDevice(address);
  if (loopback !== null) return tunnelOff ? null : loopback;
  return localPreviewUrlForDevice(address);
}

// JOCA: M-PREVIEW — a browser tab opens on this device by default when its page can.
/**
 * The page to show on this device when the user opens a browser tab, or null for the streamed
 * view. Without a tab named it is the latest tab; the page's bar leads to the stream and its tabs.
 */
export function browserTabOnDevice(
  tabs: ReadonlyArray<PreviewSessionSnapshot>,
  tabId: string | undefined,
  tunnelOff: boolean,
): { readonly tabId: string; readonly url: string } | null {
  const tab =
    tabId === undefined ? latestBrowserTab(tabs) : tabs.find((entry) => entry.tabId === tabId);
  const url = tab ? browserTabDeviceUrl(tab, tunnelOff) : null;
  return tab && url ? { tabId: tab.tabId, url } : null;
}

// JOCA: M-PREVIEW
/** The streamed tab that shows a device page: the one it came from, else one at the same address. */
export function streamedTabForPage(
  tabs: ReadonlyArray<PreviewSessionSnapshot>,
  page: { readonly url: string; readonly tabId?: string },
): PreviewSessionSnapshot | null {
  const origin = tabs.find((tab) => tab.tabId === page.tabId);
  if (origin) return origin;
  const url = loopbackUrlForDevice(page.url) ?? page.url;
  return tabs.find((tab) => loopbackUrlForDevice(browserTabUrl(tab)) === url) ?? null;
}

/** The address a local preview loads for `value`: an http(s) URL, or null when it is anything else. */
export function localPreviewUrlForDevice(value: string): string | null {
  const loopback = loopbackUrlForDevice(value);
  if (loopback !== null) return loopback;
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
}
