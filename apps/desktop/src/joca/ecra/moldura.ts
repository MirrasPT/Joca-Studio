/**
 * Visual border overlay around the shared screen/window/region and interactive region drag picker.
 * The border window uses `setContentProtection(true)` and `setIgnoreMouseEvents(true)` so it stays
 * visible to the person without stealing clicks or polluting the captured video.
 */
// oxlint-disable effecttsgo/global-timers -- region-picker timeout runs at the native Electron window boundary
import type { JocaScreenBounds } from "@t3tools/contracts";
import * as Electron from "electron";

const BORDER_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    overflow: hidden; background: transparent;
    pointer-events: none; user-select: none;
  }
  #frame {
    box-sizing: border-box;
    width: 100vw; height: 100vh;
    border: 3px solid #f97316;
    border-radius: 4px;
    box-shadow: inset 0 0 0 1px rgba(255,255,255,0.55);
  }
  body.paused #frame {
    border-style: dashed;
    border-color: #a1a1aa;
  }
</style>
</head>
<body><div id="frame"></div></body>
</html>`;

export interface ScreenBorderOverlay {
  readonly show: (bounds: JocaScreenBounds, paused?: boolean) => void;
  readonly setPaused: (paused: boolean) => void;
  /** Keeps it around a window that moves; `null` while that window is not on the screen. */
  readonly follow: (bounds: JocaScreenBounds | null) => void;
  readonly hide: () => void;
  readonly destroy: () => void;
}

export function createScreenBorderOverlay(): ScreenBorderOverlay {
  let win: Electron.BrowserWindow | null = null;
  let loaded = false;
  let pendingPaused = false;
  // Recording can stop before the page of the frame has loaded.
  let wanted = false;
  let place = "";

  const ensure = (bounds: JocaScreenBounds): Electron.BrowserWindow | null => {
    if (win && !win.isDestroyed()) return win;
    try {
      const created = new Electron.BrowserWindow({
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.max(40, Math.round(bounds.width)),
        height: Math.max(40, Math.round(bounds.height)),
        frame: false,
        transparent: true,
        resizable: false,
        movable: false,
        focusable: false,
        skipTaskbar: true,
        hasShadow: false,
        show: false,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      created.setAlwaysOnTop(true, "screen-saver");
      created.setIgnoreMouseEvents(true);
      created.setContentProtection(true);
      created.webContents.once("did-finish-load", () => {
        loaded = true;
        if (!created.isDestroyed()) {
          void created.webContents
            .executeJavaScript(
              `document.body.classList.toggle("paused", ${pendingPaused ? "true" : "false"})`,
            )
            .catch(() => undefined);
          if (wanted) created.showInactive();
        }
      });
      void created
        .loadURL(
          `data:text/html;charset=utf-8;base64,${Buffer.from(BORDER_HTML).toString("base64")}`,
        )
        .catch(() => undefined);
      win = created;
      return created;
    } catch {
      win = null;
      return null;
    }
  };

  return {
    show(bounds, paused = false) {
      pendingPaused = paused;
      wanted = true;
      place = JSON.stringify(bounds);
      const target = ensure(bounds);
      if (!target || target.isDestroyed()) return;
      target.setBounds({
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.max(40, Math.round(bounds.width)),
        height: Math.max(40, Math.round(bounds.height)),
      });
      if (loaded) {
        void target.webContents
          .executeJavaScript(
            `document.body.classList.toggle("paused", ${paused ? "true" : "false"})`,
          )
          .catch(() => undefined);
        target.showInactive();
      }
    },
    setPaused(paused) {
      pendingPaused = paused;
      if (win && !win.isDestroyed() && loaded) {
        void win.webContents
          .executeJavaScript(
            `document.body.classList.toggle("paused", ${paused ? "true" : "false"})`,
          )
          .catch(() => undefined);
      }
    },
    follow(bounds) {
      const next = JSON.stringify(bounds);
      if (!win || win.isDestroyed() || next === place) return;
      place = next;
      wanted = bounds !== null;
      if (bounds === null) {
        win.hide();
        return;
      }
      win.setBounds({
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.max(40, Math.round(bounds.width)),
        height: Math.max(40, Math.round(bounds.height)),
      });
      if (loaded && !win.isVisible()) win.showInactive();
    },
    hide() {
      wanted = false;
      if (win && !win.isDestroyed() && win.isVisible()) win.hide();
    },
    destroy() {
      const target = win;
      win = null;
      loaded = false;
      if (target && !target.isDestroyed()) target.destroy();
    },
  };
}

function buildRegionPickerHtml(hint: string): string {
  const safeHint = hint.replace(/[<>&"]/g, (ch) =>
    ch === "<" ? "&lt;" : ch === ">" ? "&gt;" : ch === "&" ? "&amp;" : "&quot;",
  );
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    overflow: hidden; background: rgba(15, 15, 20, 0.28);
    cursor: crosshair; user-select: none; font-family: system-ui, sans-serif;
  }
  #hint {
    position: fixed; top: 20px; left: 50%; transform: translateX(-50%);
    background: rgba(24, 24, 27, 0.92); color: #fff; padding: 8px 14px;
    border-radius: 8px; font-size: 13px; border: 1px solid rgba(255,255,255,0.16);
  }
  #box {
    position: fixed; display: none;
    border: 2px solid #f97316; background: rgba(249, 115, 22, 0.12);
    box-sizing: border-box; pointer-events: none;
  }
</style>
</head>
<body>
  <div id="hint">${safeHint}</div>
  <div id="box"></div>
  <script>
    const box = document.getElementById("box");
    let start = null;
    function finish(rect) {
      document.title = rect ? "JOCA_RECT:" + JSON.stringify(rect) : "JOCA_CANCEL";
    }
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") finish(null);
    });
    window.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      start = { x: e.clientX, y: e.clientY };
      box.style.display = "block";
      box.style.left = start.x + "px";
      box.style.top = start.y + "px";
      box.style.width = "0px";
      box.style.height = "0px";
    });
    window.addEventListener("mousemove", (e) => {
      if (!start) return;
      const x = Math.min(start.x, e.clientX);
      const y = Math.min(start.y, e.clientY);
      const w = Math.abs(e.clientX - start.x);
      const h = Math.abs(e.clientY - start.y);
      box.style.left = x + "px";
      box.style.top = y + "px";
      box.style.width = w + "px";
      box.style.height = h + "px";
    });
    window.addEventListener("mouseup", (e) => {
      if (!start) return;
      const x = Math.min(start.x, e.clientX);
      const y = Math.min(start.y, e.clientY);
      const width = Math.abs(e.clientX - start.x);
      const height = Math.abs(e.clientY - start.y);
      start = null;
      if (width >= 40 && height >= 40) {
        finish({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) });
      } else {
        finish(null);
      }
    });
  </script>
</body>
</html>`;
}

/** Lets the user drag a screen region on the display under the cursor. Returns `null` on cancel. */
export function pickScreenRegion(hint: string): Promise<{
  readonly region: JocaScreenBounds;
  readonly displayId: string;
  readonly scaleFactor: number;
} | null> {
  return new Promise((resolve) => {
    const display = Electron.screen.getDisplayNearestPoint(Electron.screen.getCursorScreenPoint());
    const bounds = display.bounds;
    let settled = false;

    const win = new Electron.BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    win.setAlwaysOnTop(true, "screen-saver");

    const done = (
      result: {
        readonly region: JocaScreenBounds;
        readonly displayId: string;
        readonly scaleFactor: number;
      } | null,
    ) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (!win.isDestroyed()) win.destroy();
      resolve(result);
    };

    // Never hang indefinitely if the user switches away.
    const timeout = setTimeout(() => done(null), 60_000);

    win.on("closed", () => done(null));
    win.on("blur", () => done(null));
    win.on("page-title-updated", (_event, title) => {
      if (title === "JOCA_CANCEL") {
        done(null);
        return;
      }
      if (title.startsWith("JOCA_RECT:")) {
        try {
          const local = JSON.parse(title.slice("JOCA_RECT:".length)) as JocaScreenBounds;
          done({
            region: {
              x: bounds.x + local.x,
              y: bounds.y + local.y,
              width: Math.max(40, local.width),
              height: Math.max(40, local.height),
            },
            displayId: String(display.id),
            scaleFactor: display.scaleFactor || 1,
          });
        } catch {
          done(null);
        }
      }
    });

    const html = buildRegionPickerHtml(hint);
    void win
      .loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html).toString("base64")}`)
      .catch(() => done(null));
  });
}
