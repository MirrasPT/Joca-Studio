/**
 * Shared `setDisplayMediaRequestHandler` dispatcher and one-shot main-frame grant for desktop
 * screen recording. Coexists cleanly with Joca Browser tab recording regardless of call order.
 */
// oxlint-disable effecttsgo/global-date -- Electron's display-media callback runs outside Effect fibers
import * as Electron from "electron";

export interface DisplayMediaFrameIdentity {
  readonly frameTreeNodeId: number;
  readonly processId: number;
  readonly routingId: number;
  readonly parent: unknown;
}

interface ArmedScreenCapture {
  readonly sourceId: string;
  readonly frameTreeNodeId: number;
  readonly processId: number;
  readonly routingId: number;
  readonly expiresAt: number;
}

export type PreviewDisplayMediaDelegate = (
  request: Electron.DisplayMediaRequestHandlerHandlerRequest,
  callback: (streams: Electron.Streams) => void,
) => boolean;

const ARM_TTL_MS = 15_000;
let armed: ArmedScreenCapture | null = null;

const installedSessions = new WeakSet<Electron.Session>();
const previewDelegates = new WeakMap<Electron.Session, PreviewDisplayMediaDelegate>();

export function registerPreviewDisplayMediaDelegate(
  session: Electron.Session,
  delegate: PreviewDisplayMediaDelegate,
): void {
  previewDelegates.set(session, delegate);
  ensureDisplayMediaRequestHandler(session);
}

/**
 * Installs `setDisplayMediaRequestHandler` once per Electron `Session`, routing preview tab
 * recordings first and then main-frame-authorized screen recordings.
 */
export function ensureDisplayMediaRequestHandler(session: Electron.Session): void {
  if (installedSessions.has(session)) return;
  installedSessions.add(session);
  session.setDisplayMediaRequestHandler((request, callback) => {
    const previewDelegate = previewDelegates.get(session);
    if (previewDelegate && previewDelegate(request, callback)) {
      return;
    }
    const sourceId = matchAndConsumeArmedSourceId(request.frame);
    if (!sourceId) {
      callback({});
      return;
    }
    void findScreenCaptureSource(sourceId)
      .then((source) => callback(source ? { video: source } : {}))
      .catch(() => callback({}));
  });
}

/**
 * Arms a one-shot screen capture bound strictly to the requesting window's main frame.
 * Returns `false` if called from a subframe (such as an inline HTML preview).
 */
export function armScreenCaptureSource(
  sourceId: string,
  senderFrame: DisplayMediaFrameIdentity | null | undefined,
  mainFrame: DisplayMediaFrameIdentity | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!senderFrame || !mainFrame) return false;
  if (senderFrame.parent !== null) return false;
  if (
    senderFrame.frameTreeNodeId !== mainFrame.frameTreeNodeId ||
    senderFrame.processId !== mainFrame.processId ||
    senderFrame.routingId !== mainFrame.routingId
  ) {
    return false;
  }
  armed = {
    sourceId,
    frameTreeNodeId: mainFrame.frameTreeNodeId,
    processId: mainFrame.processId,
    routingId: mainFrame.routingId,
    expiresAt: nowMs + ARM_TTL_MS,
  };
  return true;
}

export function clearArmedScreenCaptureSource(): void {
  armed = null;
}

/** Pure authorization check so tests can verify subframe rejection without consuming the grant. */
export function matchAndConsumeArmedSourceId(
  requestFrame: DisplayMediaFrameIdentity | null | undefined,
  nowMs = Date.now(),
): string | null {
  const current = armed;
  if (!current) return null;
  if (current.expiresAt < nowMs) {
    armed = null;
    return null;
  }
  // Unauthorized or subframe requests are rejected WITHOUT consuming the main window's grant.
  if (!requestFrame || requestFrame.parent !== null) return null;
  if (
    requestFrame.frameTreeNodeId !== current.frameTreeNodeId ||
    requestFrame.processId !== current.processId ||
    requestFrame.routingId !== current.routingId
  ) {
    return null;
  }
  armed = null;
  return current.sourceId;
}

async function findScreenCaptureSource(
  sourceId: string,
): Promise<Electron.DesktopCapturerSource | null> {
  const sources = await Electron.desktopCapturer.getSources({
    types: ["screen", "window"],
    thumbnailSize: { width: 1, height: 1 },
    fetchWindowIcons: false,
  });
  return sources.find((s) => s.id === sourceId) ?? null;
}
