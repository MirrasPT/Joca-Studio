// Joca Studio T3 — C3/A3.3: recorte e texto de uma zona anotada. PDF, imagem e stream do servidor:
// pixeis dos canvases/imagem. Markdown e HTML: no desktop, a janela pela ponte `jocaDesktop` (a da
// voz). Na web, o Markdown desenha-se do DOM com `html-to-image`; o HTML corre numa frame de origem
// opaca (sem `allow-same-origin`), cujo documento a app não pode ler: fica sem recorte.

export type AnnotateKind = "markdown" | "pdf" | "image" | "html" | "stream";

/** Retângulo em pixeis CSS: em coordenadas da janela (cliente) ou do conteúdo, conforme quem o usa. */
export interface ZoneRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ZoneCapture {
  readonly dataUrl: string;
  readonly width: number;
  readonly height: number;
}

// Recortes maiores do que isto encolhem; um PNG deste tamanho fica abaixo do limite de 10 MB por imagem.
const MAX_SIDE = 1600;
const MAX_TEXT = 4000;
const BLOCK_SELECTOR = "p,li,h1,h2,h3,h4,h5,h6,pre,td,th,blockquote,dt,dd,figcaption,div";

function intersect(zone: ZoneRect, box: DOMRect): ZoneRect | null {
  const left = Math.max(zone.x, box.left);
  const top = Math.max(zone.y, box.top);
  const right = Math.min(zone.x + zone.width, box.right);
  const bottom = Math.min(zone.y + zone.height, box.bottom);
  return right - left < 1 || bottom - top < 1
    ? null
    : { x: left, y: top, width: right - left, height: bottom - top };
}

function makeCanvas(width: number, height: number) {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  return context ? { canvas, context } : null;
}

function finish(canvas: HTMLCanvasElement): ZoneCapture | null {
  try {
    const dataUrl = canvas.toDataURL("image/png");
    return dataUrl.startsWith("data:image/png")
      ? { dataUrl, width: canvas.width, height: canvas.height }
      : null;
  } catch {
    // Um canvas sujo (imagem de outra origem sem CORS) não exporta: fica a zona sem recorte.
    return null;
  }
}

function capturePdf(viewport: HTMLElement, zone: ZoneRect): ZoneCapture | null {
  const pages = Array.from(viewport.querySelectorAll("canvas")).flatMap((canvas) => {
    const box = canvas.getBoundingClientRect();
    const part = box.width > 0 ? intersect(zone, box) : null;
    return part ? [{ canvas, box, part, ratio: canvas.width / box.width }] : [];
  });
  if (pages.length === 0) return null;
  const ratio = Math.max(...pages.map((page) => page.ratio));
  const output = makeCanvas(zone.width * ratio, zone.height * ratio);
  if (!output) return null;
  const { canvas, context } = output;
  const scale = canvas.width / zone.width;
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  for (const { canvas: page, box, part } of pages) {
    const kx = page.width / box.width;
    const ky = page.height / box.height;
    context.drawImage(
      page,
      (part.x - box.left) * kx,
      (part.y - box.top) * ky,
      part.width * kx,
      part.height * ky,
      (part.x - zone.x) * scale,
      (part.y - zone.y) * scale,
      part.width * scale,
      part.height * scale,
    );
  }
  return finish(canvas);
}

// O <img> pode vir de outra origem; lido por fetch (como o pdf.js e o descodificador do T3) não suja o canvas.
async function imageSource(image: HTMLImageElement): Promise<CanvasImageSource> {
  const src = image.currentSrc || image.src;
  // A CSP do desktop não deixa fazer fetch de data: URLs; desenhar uma data: URL não suja o canvas.
  if (src.startsWith("data:")) return image;
  try {
    const response = await fetch(src);
    if (response.ok) return await createImageBitmap(await response.blob());
  } catch {
    // Formatos que o createImageBitmap não lê (SVG): tenta-se o próprio elemento.
  }
  return image;
}

async function captureImage(viewport: HTMLElement, zone: ZoneRect): Promise<ZoneCapture | null> {
  const image = viewport.querySelector("img");
  if (!image || !image.naturalWidth) return null;
  // A geometria lê-se já, antes de esperar pelo fetch, para um scroll entretanto não mudar o recorte.
  const box = image.getBoundingClientRect();
  const part = box.width > 0 ? intersect(zone, box) : null;
  if (!part) return null;
  const kx = image.naturalWidth / box.width;
  const ky = image.naturalHeight / box.height;
  const source = await imageSource(image);
  const output = makeCanvas(part.width * kx, part.height * ky);
  if (!output) return null;
  const { canvas, context } = output;
  context.drawImage(
    source,
    (part.x - box.left) * kx,
    (part.y - box.top) * ky,
    part.width * kx,
    part.height * ky,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  if ("close" in source) source.close();
  return finish(canvas);
}

// O canvas do stream usa `object-contain`: a frame ocupa só a parte centrada que cabe na caixa.
function captureStream(viewport: HTMLElement, zone: ZoneRect): ZoneCapture | null {
  const source = viewport.querySelector("canvas");
  if (!source || source.width < 1 || source.height < 1) return null;
  const box = source.getBoundingClientRect();
  const fit = Math.min(box.width / source.width, box.height / source.height);
  if (!(fit > 0)) return null;
  const width = source.width * fit;
  const height = source.height * fit;
  const left = box.left + (box.width - width) / 2;
  const top = box.top + (box.height - height) / 2;
  const part = intersect(zone, new DOMRect(left, top, width, height));
  if (!part) return null;
  const output = makeCanvas(part.width / fit, part.height / fit);
  if (!output) return null;
  const { canvas, context } = output;
  context.drawImage(
    source,
    (part.x - left) / fit,
    (part.y - top) / fit,
    part.width / fit,
    part.height / fit,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  return finish(canvas);
}

// A cor de fundo que o visualizador mostra (o primeiro antepassado opaco), para o recorte não ficar transparente.
function backgroundOf(element: HTMLElement | null): string | undefined {
  for (let node = element; node; node = node.parentElement) {
    const color = getComputedStyle(node).backgroundColor;
    if (color && color !== "transparent" && color !== "rgba(0, 0, 0, 0)") return color;
  }
  return undefined;
}

// Markdown na web: o próprio DOM do visualizador, desenhado pelo `html-to-image` (carregado só aqui).
// A cópia fica sem scroll, à altura toda do conteúdo, e desloca-se para a zona ficar na origem.
async function captureMarkdown(viewport: HTMLElement, zone: ZoneRect): Promise<ZoneCapture | null> {
  const box = viewport.getBoundingClientRect();
  const part = intersect(zone, box);
  if (!part) return null;
  const x = part.x - box.left + viewport.scrollLeft;
  const y = part.y - box.top + viewport.scrollTop;
  const backgroundColor = backgroundOf(viewport);
  const { toCanvas } = await import("html-to-image");
  const canvas = await toCanvas(viewport, {
    width: part.width,
    height: part.height,
    pixelRatio: Math.min(
      window.devicePixelRatio || 1,
      MAX_SIDE / Math.max(part.width, part.height),
    ),
    style: {
      margin: "0",
      // Largura sem a barra de scroll (que a cópia não tem), para o texto partir nas mesmas linhas.
      width: `${viewport.clientWidth + viewport.clientLeft * 2}px`,
      height: `${viewport.scrollHeight + viewport.clientTop * 2}px`,
      maxHeight: "none",
      overflow: "hidden",
      transform: `translate(${-x}px, ${-y}px)`,
      transformOrigin: "0 0",
    },
    ...(backgroundColor ? { backgroundColor } : {}),
    // O botão de anotar flutua dentro do visualizador: não entra no recorte.
    filter: (node) => !(node instanceof HTMLElement && node.dataset.jocaAnnotateUi !== undefined),
  });
  return finish(canvas);
}

/** O recorte da zona (em coordenadas da janela) ou `null` quando não há pixeis a recortar. */
export function captureZone(
  kind: AnnotateKind,
  viewport: HTMLElement,
  zone: ZoneRect,
): Promise<ZoneCapture | null> {
  if (kind === "pdf") return Promise.resolve(capturePdf(viewport, zone));
  if (kind === "image") return captureImage(viewport, zone).catch(() => null);
  if (kind === "stream") return Promise.resolve(captureStream(viewport, zone));
  if (kind === "markdown") return captureMarkdown(viewport, zone).catch(() => null);
  return Promise.resolve(null);
}

interface JocaDesktopCapture {
  readonly captureChatImage: (input: {
    readonly rect: ZoneRect;
    readonly devicePixelRatio: number;
  }) => Promise<unknown>;
}

const WINDOW_CAPTURE_TIMEOUT_MS = 3_000;

function jocaDesktop(): JocaDesktopCapture | undefined {
  return (window as unknown as { jocaDesktop?: JocaDesktopCapture }).jocaDesktop;
}

/** Só no desktop: a janela da app, recortada pelo processo principal. */
export const canCaptureWindow = (): boolean => jocaDesktop() !== undefined;

/**
 * A zona tal como a janela a mostra (HTML numa frame isolada, Markdown com fontes e imagens).
 * Quem chama esconde a camada de anotação antes, para ela não entrar no recorte.
 */
export async function captureWindowZone(zone: ZoneRect): Promise<ZoneCapture | null> {
  const bridge = jocaDesktop();
  if (!bridge) return null;
  try {
    const result = (await Promise.race([
      bridge.captureChatImage({ rect: zone, devicePixelRatio: window.devicePixelRatio }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), WINDOW_CAPTURE_TIMEOUT_MS)),
    ])) as { mimeType?: unknown; dataBase64?: unknown } | null;
    if (result?.mimeType !== "image/jpeg" || typeof result.dataBase64 !== "string") return null;
    // A ponte devolve JPEG; o compositor e as anotações do T3 trabalham com PNG.
    const image = new Image();
    image.src = `data:image/jpeg;base64,${result.dataBase64}`;
    await image.decode();
    const output = makeCanvas(image.naturalWidth, image.naturalHeight);
    if (!output) return null;
    output.context.drawImage(image, 0, 0, output.canvas.width, output.canvas.height);
    return finish(output.canvas);
  } catch {
    return null;
  }
}

// JOCA: anotar-ferramentas
/**
 * Pinta o traço por cima do recorte da sua zona, porque a camada não entra na captura. `zone` e os
 * `paths` estão nas mesmas coordenadas. Sem conseguir pintar, devolve o recorte tal como veio.
 */
export async function drawStrokeOnCapture(
  capture: ZoneCapture,
  zone: ZoneRect,
  stroke: { readonly paths: ReadonlyArray<string>; readonly width: number; readonly color: string },
): Promise<ZoneCapture> {
  try {
    const image = new Image();
    image.src = capture.dataUrl;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = capture.width;
    canvas.height = capture.height;
    const context = canvas.getContext("2d");
    if (!context) return capture;
    context.drawImage(image, 0, 0);
    const scale = capture.width / zone.width;
    context.setTransform(scale, 0, 0, scale, -zone.x * scale, -zone.y * scale);
    context.strokeStyle = stroke.color;
    context.lineWidth = stroke.width;
    context.lineCap = "round";
    context.lineJoin = "round";
    for (const path of stroke.paths) context.stroke(new Path2D(path));
    return finish(canvas) ?? capture;
  } catch {
    // Um recorte que não se descodifica segue sem o traço; o traço vai na anotação na mesma.
    return capture;
  }
}

/** O texto que a zona toca (em coordenadas da janela), bloco a bloco. */
export function zoneText(viewport: HTMLElement, zone: ZoneRect): string {
  const walker = document.createTreeWalker(viewport, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let text = "";
  let lastBlock: Element | null = null;
  for (let node = walker.nextNode(); node && text.length < MAX_TEXT; node = walker.nextNode()) {
    if (!node.textContent?.trim()) continue;
    range.selectNodeContents(node);
    const touches = Array.from(range.getClientRects()).some((box) => intersect(zone, box) !== null);
    if (!touches) continue;
    const block = node.parentElement?.closest(BLOCK_SELECTOR) ?? null;
    text += block === lastBlock ? node.textContent : `\n${node.textContent}`;
    lastBlock = block;
  }
  return text
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_TEXT);
}
