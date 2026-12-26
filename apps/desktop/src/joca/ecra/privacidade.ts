/**
 * Masks password fields across all Joca Browser `<webview>` tabs (including tabs opened before
 * recording started, subframes/iframes, navigations and "show password" type toggles).
 */
import * as Electron from "electron";

const JOCA_PASSWORD_SHIELD_ATTR = "data-joca-password-masked";
const STYLE_ID = "__joca_screen_password_shield_style__";
const OBSERVER_KEY = "__jocaScreenPasswordShieldStop__";

const PASSWORD_MASK_CSS = `
input[type="password"],
input[autocomplete*="password" i],
input[autocomplete="one-time-code" i],
input[${JOCA_PASSWORD_SHIELD_ATTR}="true"],
[data-joca-vault-secret="true"] {
  color: transparent !important;
  -webkit-text-fill-color: transparent !important;
  -webkit-text-security: disc !important;
  text-shadow: none !important;
  caret-color: transparent !important;
  background-color: #18181b !important;
  background-image: repeating-linear-gradient(
    -45deg,
    #18181b,
    #18181b 6px,
    #27272a 6px,
    #27272a 12px
  ) !important;
  border-color: #f97316 !important;
}
`;

function buildFrameShieldEnableScript(): string {
  const cssJson = JSON.stringify(PASSWORD_MASK_CSS);
  const attrJson = JSON.stringify(JOCA_PASSWORD_SHIELD_ATTR);
  const styleIdJson = JSON.stringify(STYLE_ID);
  const keyJson = JSON.stringify(OBSERVER_KEY);
  return `(() => {
    try {
      const ATTR = ${attrJson};
      const STYLE_ID = ${styleIdJson};
      const KEY = ${keyJson};
      if (typeof window[KEY] === "function") window[KEY]();

      let style = document.getElementById(STYLE_ID);
      if (!style) {
        style = document.createElement("style");
        style.id = STYLE_ID;
        (document.head || document.documentElement).appendChild(style);
      }
      style.textContent = ${cssJson};

      const isSensitiveInput = (el) => {
        if (!el || el.tagName !== "INPUT") return false;
        const type = (el.getAttribute("type") || "").toLowerCase();
        const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
        return (
          type === "password" ||
          ac.includes("password") ||
          ac === "one-time-code" ||
          el.hasAttribute(ATTR)
        );
      };

      const markAll = (root) => {
        if (!root || !root.querySelectorAll) return;
        for (const el of root.querySelectorAll("input")) {
          if (isSensitiveInput(el)) el.setAttribute(ATTR, "true");
        }
      };

      markAll(document);

      // Keep inputs masked even if a "Show password" button switches type="password" to type="text".
      const observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.type === "attributes" && m.target instanceof Element) {
            if (isSensitiveInput(m.target)) m.target.setAttribute(ATTR, "true");
          } else if (m.type === "childList") {
            for (const node of m.addedNodes) {
              if (node instanceof Element) {
                if (isSensitiveInput(node)) node.setAttribute(ATTR, "true");
                markAll(node);
              }
            }
          }
        }
      });
      observer.observe(document.documentElement || document, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["type", "autocomplete"],
      });

      window[KEY] = () => {
        observer.disconnect();
        const s = document.getElementById(STYLE_ID);
        if (s) s.remove();
        for (const el of document.querySelectorAll("[" + ATTR + "]")) {
          el.removeAttribute(ATTR);
        }
        delete window[KEY];
      };
    } catch {}
  })()`;
}

function buildFrameShieldDisableScript(): string {
  const keyJson = JSON.stringify(OBSERVER_KEY);
  const styleIdJson = JSON.stringify(STYLE_ID);
  const attrJson = JSON.stringify(JOCA_PASSWORD_SHIELD_ATTR);
  return `(() => {
    try {
      if (typeof window[${keyJson}] === "function") {
        window[${keyJson}]();
      } else {
        const s = document.getElementById(${styleIdJson});
        if (s) s.remove();
        for (const el of document.querySelectorAll("[" + ${attrJson} + "]")) {
          el.removeAttribute(${attrJson});
        }
      }
    } catch {}
  })()`;
}

export interface BrowserPrivacyShield {
  readonly enable: () => Promise<void>;
  readonly disable: () => Promise<void>;
  readonly isActive: () => boolean;
}

export function createBrowserPrivacyShield(options?: {
  readonly getAllWebContents?: () => ReadonlyArray<Electron.WebContents>;
  readonly onWebContentsCreated?: (
    listener: (event: Electron.Event, wc: Electron.WebContents) => void,
  ) => () => void;
  readonly isTargetWebContents?: (wc: Electron.WebContents) => boolean;
}): BrowserPrivacyShield {
  const getAll = options?.getAllWebContents ?? (() => Electron.webContents.getAllWebContents());
  const isTarget =
    options?.isTargetWebContents ??
    ((wc: Electron.WebContents) => !wc.isDestroyed() && wc.getType() === "webview");

  const enableScript = buildFrameShieldEnableScript();
  const disableScript = buildFrameShieldDisableScript();
  const trackedCleanups = new Map<Electron.WebContents, () => void>();
  let unsubCreated: (() => void) | null = null;
  let active = false;

  const applyToAllFrames = async (wc: Electron.WebContents) => {
    if (!active || wc.isDestroyed()) return;
    const main = wc.mainFrame;
    const frames = main ? main.framesInSubtree : [];
    await Promise.all(
      frames.map((frame) =>
        frame.isDestroyed()
          ? Promise.resolve()
          : frame.executeJavaScript(enableScript, false).catch(() => undefined),
      ),
    );
  };

  const removeFromAllFrames = async (wc: Electron.WebContents) => {
    if (wc.isDestroyed()) return;
    const main = wc.mainFrame;
    const frames = main ? main.framesInSubtree : [];
    await Promise.all(
      frames.map((frame) =>
        frame.isDestroyed()
          ? Promise.resolve()
          : frame.executeJavaScript(disableScript, false).catch(() => undefined),
      ),
    );
  };

  const trackWebContents = (wc: Electron.WebContents) => {
    if (!active || !isTarget(wc) || trackedCleanups.has(wc)) return;
    const reapply = () => {
      void applyToAllFrames(wc);
    };
    const onDestroyed = () => {
      trackedCleanups.delete(wc);
    };
    wc.on("dom-ready", reapply);
    wc.on("did-finish-load", reapply);
    wc.on("did-frame-finish-load", reapply);
    wc.on("did-navigate", reapply);
    wc.on("did-navigate-in-page", reapply);
    wc.once("destroyed", onDestroyed);
    trackedCleanups.set(wc, () => {
      if (!wc.isDestroyed()) {
        wc.removeListener("dom-ready", reapply);
        wc.removeListener("did-finish-load", reapply);
        wc.removeListener("did-frame-finish-load", reapply);
        wc.removeListener("did-navigate", reapply);
        wc.removeListener("did-navigate-in-page", reapply);
        wc.removeListener("destroyed", onDestroyed);
      }
    });
  };

  return {
    isActive() {
      return active;
    },
    async enable() {
      if (active) return;
      active = true;
      const onCreated = (_event: Electron.Event, wc: Electron.WebContents) => {
        if (!active || !isTarget(wc)) return;
        trackWebContents(wc);
        void applyToAllFrames(wc);
      };
      if (options?.onWebContentsCreated) {
        unsubCreated = options.onWebContentsCreated(onCreated);
      } else {
        Electron.app.on("web-contents-created", onCreated);
        unsubCreated = () => Electron.app.removeListener("web-contents-created", onCreated);
      }
      const existing = getAll().filter(isTarget);
      for (const wc of existing) trackWebContents(wc);
      await Promise.all(existing.map((wc) => applyToAllFrames(wc)));
    },
    async disable() {
      if (!active) return;
      active = false;
      unsubCreated?.();
      unsubCreated = null;
      const entries = [...trackedCleanups.entries()];
      trackedCleanups.clear();
      for (const [, detach] of entries) detach();
      await Promise.all(entries.map(([wc]) => removeFromAllFrames(wc)));
    },
  };
}
