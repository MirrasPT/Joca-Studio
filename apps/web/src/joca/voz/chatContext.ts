// Joca Studio — V1.2: o chat atual como contexto da limpeza da transcrição por voz.
// Desktop: imagem da zona do chat pela ponte `jocaDesktop`. Web/telemóvel: sem captura sem permissão
// nem biblioteca de captura do DOM no repo, segue o texto visível. O servidor escolhe qual usa.
import type { JocaSpeechCleanupChatContext } from "@t3tools/contracts";

type CapturedImage = NonNullable<JocaSpeechCleanupChatContext["image"]>;

interface JocaDesktopBridge {
  readonly captureChatImage: (input: {
    readonly rect: { x: number; y: number; width: number; height: number };
    readonly devicePixelRatio: number;
  }) => Promise<unknown>;
}

const MAX_VISIBLE_CHARS = 6_000;
const CAPTURE_TIMEOUT_MS = 3_000;

function jocaDesktop(): JocaDesktopBridge | undefined {
  return (window as unknown as { jocaDesktop?: JocaDesktopBridge }).jocaDesktop;
}

/** A zona do chat com o foco (o compositor que ditou); senão a maior visível. */
function activeChatCanvas(): HTMLElement | null {
  const canvases = Array.from(document.querySelectorAll<HTMLElement>("[data-chat-canvas]"));
  const focused = document.activeElement;
  const withFocus = canvases.find((canvas) => focused !== null && canvas.contains(focused));
  if (withFocus) return withFocus;
  let best: HTMLElement | null = null;
  let bestArea = 0;
  for (const canvas of canvases) {
    const { width, height } = canvas.getBoundingClientRect();
    if (width * height > bestArea) {
      best = canvas;
      bestArea = width * height;
    }
  }
  return best;
}

function isCapturedImage(value: unknown): value is CapturedImage {
  if (typeof value !== "object" || value === null) return false;
  const image = value as Record<string, unknown>;
  return (
    image.mimeType === "image/jpeg" &&
    typeof image.dataBase64 === "string" &&
    image.dataBase64.length > 0 &&
    typeof image.width === "number" &&
    typeof image.height === "number"
  );
}

async function captureImage(canvas: HTMLElement): Promise<CapturedImage | undefined> {
  const bridge = jocaDesktop();
  if (!bridge) return undefined;
  const { x, y, width, height } = canvas.getBoundingClientRect();
  try {
    const result = await Promise.race([
      bridge.captureChatImage({
        rect: { x, y, width, height },
        devicePixelRatio: window.devicePixelRatio,
      }),
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), CAPTURE_TIMEOUT_MS)),
    ]);
    return isCapturedImage(result) ? result : undefined;
  } catch {
    return undefined;
  }
}

function visibleText(canvas: HTMLElement): string {
  const text = canvas.innerText.replace(/\n{3,}/g, "\n\n").trim();
  return text.length > MAX_VISIBLE_CHARS ? text.slice(-MAX_VISIBLE_CHARS) : text;
}

/** Nunca rejeita: sem contexto, a limpeza segue como no T3. */
async function captureJocaChatContext(): Promise<JocaSpeechCleanupChatContext | undefined> {
  try {
    const canvas = activeChatCanvas();
    if (!canvas) return undefined;
    const image = await captureImage(canvas);
    const text = visibleText(canvas);
    if (!image && !text) return undefined;
    return { ...(image ? { image } : {}), ...(text ? { visibleText: text } : {}) };
  } catch {
    return undefined;
  }
}

/** O que o pedido de limpeza recebe: a captura, só com o interruptor ligado. */
export function jocaChatContextFor(settings: {
  readonly jocaSpeechCleanupChatImage: boolean;
}): (() => Promise<JocaSpeechCleanupChatContext | undefined>) | undefined {
  return settings.jocaSpeechCleanupChatImage ? captureJocaChatContext : undefined;
}
