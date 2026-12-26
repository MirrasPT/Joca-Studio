import type { DesktopAppBranding } from "@t3tools/contracts";
import { formatAppDisplayName, resolveWebAppStageLabel } from "./branding.logic";

function readInjectedDesktopAppBranding(): DesktopAppBranding | null {
  if (typeof window === "undefined") {
    return null;
  }

  return window.desktopBridge?.getAppBranding() ?? null;
}

const injectedDesktopAppBranding = readInjectedDesktopAppBranding();
// JOCA: B3.1, B3.13 — nome visível em maiúsculas; o `baseName` do desktop (nome interno da app) fica de fora.
export const APP_BASE_NAME = "JOCA STUDIO";
export const APP_STAGE_LABEL =
  injectedDesktopAppBranding?.stageLabel ??
  resolveWebAppStageLabel({ development: import.meta.env.DEV });
export const APP_DISPLAY_NAME =
  injectedDesktopAppBranding?.displayName ??
  formatAppDisplayName({ baseName: APP_BASE_NAME, stageLabel: APP_STAGE_LABEL });
export const APP_VERSION = import.meta.env.APP_VERSION || "0.0.0";
