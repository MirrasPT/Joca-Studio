// Joca Studio T3 — C3: zonas livres nos visualizadores (Markdown, PDF, imagem, HTML); A3.3: a mesma
// camada sobre o stream do browser do servidor. Montado com uma linha em cada sítio (IDs C3 e A3). Arrasta-se um retângulo,
// escreve-se um comentário por zona e «Add to chat» deixa um par recorte + comentário por zona
// no compositor, por enviar.

import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { resolveAnnotationSubmission } from "@t3tools/shared/annotationKeyboard";
import {
  addStrokePoint,
  openStrokePath,
  startStroke,
  strokeBounds,
  type StrokeGeometry,
} from "@t3tools/shared/annotationStroke";
import { SquareDashedMousePointerIcon, XIcon } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { useGT } from "gt-react";

import { requestConfirmDialog } from "~/confirmDialog";

import { FileSurfaceAction } from "~/components/files/fileSurfaceChrome";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useComposerHandleContext } from "~/composerHandleContext";
import { useThreadRouteTarget } from "~/hooks/useThreadRouteTarget";
import { observeResize } from "~/lib/observeResize";
import { cn, randomUUID } from "~/lib/utils";
import { readPreviewAnnotationTheme } from "~/browser/annotationTheme";
import {
  TextFieldSpeechControls,
  useTextFieldSpeech,
  type TextFieldSpeech,
} from "~/speech/useTextFieldSpeech";
import { useThreadShell } from "~/state/entities";
import { beginAnnotationHold } from "~/joca/preview/annotationHold";

import {
  type AnnotateKind,
  canCaptureWindow,
  captureWindowZone,
  captureZone,
  drawStrokeOnCapture,
  type ZoneCapture,
  type ZoneRect,
  zoneText,
} from "./capture";
import {
  createDictationBoard,
  DICTATION_SUBMIT_TIMEOUT_MS,
  type DictationBoard,
} from "./dictationWait";
import { addZonesToComposer, type AnnotatedStroke, type AnnotatedZone } from "./send";
import { textoDoEcra } from "~/joca/i18n/texto";

const MIN_ZONE = 6;
// JOCA: anotar-ferramentas — as ferramentas, os rótulos, os atalhos e a espessura do traço são os do
// browser (`apps/desktop/src/preview/PickPreload.ts`); «Select» escolhe elementos do DOM e aqui não há.
type AnnotateTool = "marquee" | "draw" | "erase";
const TOOLS: ReadonlyArray<readonly [AnnotateTool, string, string, string]> = [
  ["marquee", "Region", "Draw a region (R)", "r"],
  ["draw", "Draw", "Draw freehand (D)", "d"],
  ["erase", "Erase", "Remove an annotation target (E)", "e"],
];
const STROKE_WIDTH = 4;
const ERASE_SLOP = 6;

function zoneAt(
  zones: ReadonlyArray<AnnotatedZone>,
  point: { x: number; y: number },
): AnnotatedZone | undefined {
  return zones.findLast((zone) => {
    const { x, y, width, height } = zone.rect;
    if (point.x < x || point.y < y || point.x > x + width || point.y > y + height) return false;
    if (!zone.stroke) return true;
    const reach = zone.stroke.width / 2 + ERASE_SLOP;
    return zone.stroke.points.some(
      (stroke) => Math.hypot(stroke.x - point.x, stroke.y - point.y) <= reach,
    );
  });
}

function StrokePaths(props: { readonly paths: ReadonlyArray<string>; readonly width: number }) {
  return (
    <g
      fill="none"
      className="stroke-primary"
      strokeWidth={props.width}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {props.paths.map((path) => (
        <path key={path} d={path} />
      ))}
    </g>
  );
}
// Um pedido de «anotar» que troca o visualizador (PDF nativo → PDF.js) vale só para a montagem seguinte.
const ANNOTATE_ON_MOUNT_MS = 10_000;

type ZonesRef = { current: ReadonlyArray<AnnotatedZone> };

/** Fechar sem perguntar quando nenhuma zona tem comentário; com comentários, confirma primeiro. */
async function confirmDiscardZones(zones: ReadonlyArray<AnnotatedZone>): Promise<boolean> {
  const commented = zones.filter((zone) => zone.comment.trim() !== "").length;
  if (commented === 0) return true;
  const message = `Discard ${commented} commented ${commented === 1 ? "zone" : "zones"}?\nTheir comments have not been added to the chat.`;
  return (
    (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message)
  );
}

// Camadas abertas agora: fechar o separador que as mostra pergunta antes (`useRightPanelSurfaceClose`).
const openZones = new Set<ZonesRef>();

/**
 * Para quem fecha o anfitrião da camada (o separador do ficheiro ou do browser). `false` = nenhuma
 * zona comentada aberta, fecha-se já. `true` = perguntou; se o dono descartar, chama `proceed`.
 */
export function confirmBeforeClosingZones(proceed: () => void): boolean {
  const zones = Array.from(openZones).flatMap((ref) => ref.current);
  if (!zones.some((zone) => zone.comment.trim() !== "")) return false;
  void confirmDiscardZones(zones).then((discard) => {
    if (!discard) return;
    for (const ref of openZones) ref.current = [];
    proceed();
  });
  return true;
}

let annotateOnMount: { kind: AnnotateKind; at: number } | null = null;

function consumeAnnotateOnMount(kind: AnnotateKind): boolean {
  const request = annotateOnMount;
  if (!request || request.kind !== kind) return false;
  annotateOnMount = null;
  return Date.now() - request.at < ANNOTATE_ON_MOUNT_MS;
}

const nextPaint = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );

interface ViewportBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly scrollLeft: number;
  readonly scrollTop: number;
}

function measure(viewport: HTMLElement): ViewportBox {
  const box = viewport.getBoundingClientRect();
  return {
    left: box.left + viewport.clientLeft,
    top: box.top + viewport.clientTop,
    width: viewport.clientWidth,
    height: viewport.clientHeight,
    scrollLeft: viewport.scrollLeft,
    scrollTop: viewport.scrollTop,
  };
}

function scrollParent(node: Element | null): HTMLElement | null {
  for (let element = node?.parentElement ?? null; element; element = element.parentElement) {
    const { overflowY } = getComputedStyle(element);
    if (overflowY === "auto" || overflowY === "scroll") return element;
  }
  return null;
}

function normalize(start: { x: number; y: number }, end: { x: number; y: number }): ZoneRect {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

type SpeechTarget = { readonly environmentId: EnvironmentId; readonly projectId: ProjectId | null };

const dictating = (speech: TextFieldSpeech) =>
  speech.state.phase !== "idle" && speech.state.phase !== "error";

interface ZoneCommentProps {
  readonly index: number;
  readonly zoneId: string;
  readonly comment: string;
  readonly speechTarget: SpeechTarget | null;
  readonly dictations: DictationBoard;
  readonly onChange: (comment: string) => void;
  readonly onKeyDown: (event: ReactKeyboardEvent<HTMLTextAreaElement>) => void;
}

function ZoneField(props: {
  readonly index: number;
  readonly comment: string;
  readonly onChange: (comment: string) => void;
  readonly onKeyDown: (event: ReactKeyboardEvent<HTMLTextAreaElement>) => void;
  readonly textareaRef?: RefObject<HTMLTextAreaElement | null>;
  readonly speech?: TextFieldSpeech;
}) {
  const { index, comment, onChange, onKeyDown, textareaRef, speech } = props;
  const gt = useGT();
  return (
    // JOCA: anotar-ferramentas — o fundo do popover, como o editor do browser: o Textarea escuro é
    // translúcido e por cima de uma imagem não se lia.
    <div
      className="flex flex-col gap-1 rounded-lg bg-popover p-1 text-popover-foreground shadow-md"
      data-joca-dictating={speech && dictating(speech) ? "" : undefined}
    >
      <Textarea
        ref={textareaRef}
        size="sm"
        rows={2}
        autoFocus
        readOnly={speech?.freezesEditor}
        aria-label={gt`Comment for zone ${{ n: index + 1 }}`}
        placeholder={gt`Comment on this zone`}
        value={comment}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {speech ? (
        <div className="flex flex-wrap items-center justify-end gap-1">
          <TextFieldSpeechControls speech={speech} />
        </div>
      ) : null}
    </div>
  );
}

// JOCA: U5 — a nota da zona dita para si própria: com `targetRef`, o atalho de voz é dela enquanto
// tem o foco, em vez de ir para o compositor do chat.
function ZoneComment(props: ZoneCommentProps) {
  if (!props.speechTarget) return <ZoneField {...props} />;
  return <DictatedZoneComment {...props} speechTarget={props.speechTarget} />;
}

function DictatedZoneComment(props: ZoneCommentProps & { readonly speechTarget: SpeechTarget }) {
  const { zoneId, comment, speechTarget, dictations, onChange } = props;
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const speech = useTextFieldSpeech({
    environmentId: speechTarget.environmentId,
    projectId: speechTarget.projectId,
    ownerKey: JSON.stringify(["joca-annotate-zone", zoneId]),
    text: comment,
    textareaRef,
    onTextChange: onChange,
  });
  const { state, stop } = speech;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reports this note's dictation to the layer, which waits for it before adding the zones to the chat.
  useEffect(() => {
    dictations.report(zoneId, { state, stop });
  }, [dictations, zoneId, state, stop]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A note that leaves the layer no longer holds the send back.
  useEffect(() => () => dictations.report(zoneId, null), [dictations, zoneId]);
  return <ZoneField {...props} textareaRef={textareaRef} speech={speech} />;
}

function AnnotateOverlay(props: {
  readonly kind: AnnotateKind;
  readonly name: string;
  readonly viewport: HTMLElement;
  readonly onClose: () => void;
  /** Quem abre a camada lê aqui as zonas para confirmar antes de a fechar por fora. */
  readonly zonesRef: ZonesRef;
  /** O chat de destino quando quem monta o sabe (o browser); senão, o chat da rota. */
  readonly threadRef?: ScopedThreadRef | undefined;
  /** U5: o separador do browser anotado (stream); `null` nos ficheiros segura só o chat. */
  readonly holdTabId?: string | null;
}) {
  const { kind, name, viewport, onClose, zonesRef } = props;
  const gt = useGT();
  const routeTarget = useThreadRouteTarget();
  const composer = useComposerHandleContext();
  const [box, setBox] = useState(() => measure(viewport));
  const [zones, setZones] = useState<ReadonlyArray<AnnotatedZone>>([]);
  // Capturas da janela em curso: a camada fica transparente para não entrar no recorte.
  const [windowCaptures, setWindowCaptures] = useState(0);
  const [drag, setDrag] = useState<{ start: { x: number; y: number }; rect: ZoneRect } | null>(
    null,
  );
  // JOCA: anotar-ferramentas
  const [tool, setTool] = useState<AnnotateTool>("marquee");
  const stroke = useRef<StrokeGeometry | null>(null);
  const [drawing, setDrawing] = useState<{ closed: string[]; open: string } | null>(null);
  const target =
    props.threadRef ??
    (routeTarget
      ? routeTarget.kind === "server"
        ? routeTarget.threadRef
        : routeTarget.draftId
      : null);
  // JOCA: U5 — o ditado corre no ambiente e projeto do chat de destino; sem chat, a nota fica sem voz.
  const serverRef = typeof target === "string" ? null : target;
  const draftThread = useComposerDraftStore((store) =>
    target ? store.getDraftThread(target) : null,
  );
  const threadShell = useThreadShell(serverRef);
  const speechTarget: SpeechTarget | null = draftThread
    ? { environmentId: draftThread.environmentId, projectId: draftThread.projectId }
    : serverRef
      ? { environmentId: serverRef.environmentId, projectId: threadShell?.projectId ?? null }
      : null;
  const root = useRef<HTMLDivElement>(null);
  // JOCA: U5
  const [dictations] = useState(createDictationBoard);
  const [waitingForDictation, setWaitingForDictation] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Mirrors the zones for the owner's toggle, which asks before discarding commented ones.
  useEffect(() => {
    zonesRef.current = zones;
  }, [zones, zonesRef]);

  // JOCA: U5
  const holdEnvironmentId = serverRef?.environmentId;
  const holdThreadId = serverRef?.threadId;
  const holdTabId = props.holdTabId ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Holds the chat on the server while the layer is open, so the agent works in a background tab.
  useEffect(() => {
    if (!holdEnvironmentId || !holdThreadId) return;
    return beginAnnotationHold(
      scopeThreadRef(holdEnvironmentId, holdThreadId),
      kind === "stream" ? "stream" : "file",
      holdTabId,
    );
  }, [holdEnvironmentId, holdThreadId, kind, holdTabId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Registers the open overlay so closing its panel tab asks before discarding commented zones.
  useEffect(() => {
    openZones.add(zonesRef);
    return () => {
      openZones.delete(zonesRef);
    };
  }, [zonesRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Follow the viewer's scroll and size so the fixed overlay keeps covering what the viewer shows.
  useLayoutEffect(() => {
    const update = () => setBox(measure(viewport));
    update();
    viewport.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    const stopObserving = observeResize(viewport, update);
    return () => {
      viewport.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      stopObserving();
    };
  }, [viewport]);

  const empty = zones.length === 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Escape leaves annotation mode through a window listener while no zone holds a comment to lose.
  useEffect(() => {
    if (!empty) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [empty, onClose]);

  const toContent = (event: ReactPointerEvent) => ({
    x: event.clientX - box.left + viewport.scrollLeft,
    y: event.clientY - box.top + viewport.scrollTop,
  });

  const updateZone = (id: string, change: Partial<AnnotatedZone>) =>
    setZones((current) => current.map((zone) => (zone.id === id ? { ...zone, ...change } : zone)));

  const addZone = (rect: ZoneRect, drawn?: AnnotatedStroke) => {
    const id = randomUUID();
    const now = measure(viewport);
    const client = {
      x: rect.x - now.scrollLeft + now.left,
      y: rect.y - now.scrollTop + now.top,
      width: rect.width,
      height: rect.height,
    };
    const text = kind === "markdown" ? zoneText(viewport, client) : "";
    const fromWindow = (kind === "markdown" || kind === "html") && canCaptureWindow();
    // Na web o Markdown recorta-se do DOM; o HTML (frame de origem opaca) fica sem recorte.
    const pending = fromWindow || kind !== "html";
    setZones((current) => [
      ...current,
      { id, rect, comment: "", capture: null, text, pending, stroke: drawn },
    ]);
    if (!pending) return;
    const withStroke = (capture: ZoneCapture | null) =>
      capture && drawn
        ? drawStrokeOnCapture(capture, rect, {
            paths: drawn.paths,
            width: drawn.width,
            color: readPreviewAnnotationTheme().primary,
          })
        : capture;
    if (!fromWindow) {
      void captureZone(kind, viewport, client)
        .then(withStroke)
        .then((capture) => updateZone(id, { capture, pending: false }));
      return;
    }
    setWindowCaptures((count) => count + 1);
    void nextPaint()
      .then(() => captureWindowZone(client))
      .then(withStroke)
      .then((capture) => updateZone(id, { capture, pending: false }))
      .finally(() => setWindowCaptures((count) => count - 1));
  };

  const addToChat = async () => {
    if (!target) {
      toastManager.add(
        stackedThreadToast({ type: "error", title: gt`Open a chat to add annotations.` }),
      );
      return;
    }
    // JOCA: U5 — owner decision: a note still dictating finishes first, then the zones go with its text.
    setWaitingForDictation(true);
    const dictation = await dictations.wait();
    // Closed while waiting: nothing to add.
    if (!root.current) return;
    setWaitingForDictation(false);
    // JOCA: U5 — Escape while waiting drops the send; the zones stay open with their text.
    if (dictation.kind === "cancelled") return;
    if (dictation.kind !== "done") {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: gt`Zones added without the dictation`,
          description:
            dictation.kind === "failed"
              ? textoDoEcra(dictation.error)
              : gt`The dictation took longer than ${{ seconds: DICTATION_SUBMIT_TIMEOUT_MS / 1_000 }} seconds.`,
        }),
      );
    }
    const dropped = addZonesToComposer(target, name, zonesRef.current);
    if (dropped > 0) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Some zones were added without their crop`,
          description: gt`The crop was too large or the composer had no room for it.`,
        }),
      );
    }
    onClose();
    composer?.current?.focusAtEnd();
  };

  const pending = zones.some((zone) => zone.pending);
  // Enquanto o diálogo de confirmação está aberto, o Escape é dele.
  const confirming = useRef(false);
  const cancel = () => {
    confirming.current = true;
    void confirmDiscardZones(zonesRef.current)
      .then((discard) => {
        if (discard) onClose();
      })
      .finally(() => {
        confirming.current = false;
      });
  };

  // JOCA: anotar-ferramentas — Enter numa nota junta as zonas ao chat, como no editor do browser
  // (Shift+Enter muda de linha). Daqui nada se envia, por isso o «send» não existe.
  const submitFromNote = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    const submission = resolveAnnotationSubmission(
      {
        isTrusted: event.nativeEvent.isTrusted,
        key: event.key,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        isComposing: event.nativeEvent.isComposing,
      },
      false,
    );
    if (submission !== "attach") return;
    event.preventDefault();
    if (!pending && !waitingForDictation) void addToChat();
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- JOCA: anotar-ferramentas — the browser tool shortcuts (R, D, E) through a window listener, ignored while typing in a note.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || target.closest("input, textarea, select"))
      ) {
        return;
      }
      const match = TOOLS.find((entry) => entry[3] === event.key.toLowerCase());
      if (match) setTool(match[0]);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const finishStroke = () => {
    const geometry = stroke.current;
    stroke.current = null;
    setDrawing(null);
    if (!geometry || !drawing || geometry.points.length < 2) return;
    addZone(strokeBounds(geometry, STROKE_WIDTH), {
      paths: [...drawing.closed, openStrokePath(geometry)],
      points: geometry.points,
      width: STROKE_WIDTH,
    });
  };

  const commented = zones.some((zone) => zone.comment.trim() !== "");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- JOCA: U5 — Escape while «Add to chat» waits for dictation drops the send (owner decision); it must run in the same key event, before the note reports its cancelled dictation.
  useEffect(() => {
    if (!waitingForDictation) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") dictations.cancel();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [waitingForDictation, dictations]);
  const onEscape = useEffectEvent(cancel);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- With commented zones, Escape asks first; the capture phase runs before a host dialog closes on Escape.
  useEffect(() => {
    if (!commented) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || confirming.current) return;
      // JOCA: U5 — com uma nota a gravar, o Escape cancela o ditado (useDictationShortcut).
      if (root.current?.querySelector("[data-joca-dictating]")) return;
      event.preventDefault();
      event.stopPropagation();
      onEscape();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [commented]);

  return createPortal(
    <div
      ref={root}
      className="fixed z-50 cursor-crosshair touch-none overflow-hidden ring-2 ring-primary/40 ring-inset select-none"
      style={{
        left: box.left,
        top: box.top,
        width: box.width,
        height: box.height,
        ...(windowCaptures > 0 ? { opacity: 0 } : {}),
      }}
      onWheel={(event) => viewport.scrollBy({ left: event.deltaX, top: event.deltaY })}
      onPointerDown={(event) => {
        if (event.button !== 0 || event.target !== event.currentTarget) return;
        const start = toContent(event);
        // JOCA: anotar-ferramentas
        if (tool === "erase") {
          const hit = zoneAt(zones, start);
          if (hit) setZones((current) => current.filter((zone) => zone.id !== hit.id));
          return;
        }
        event.currentTarget.setPointerCapture(event.pointerId);
        if (tool === "draw") {
          stroke.current = startStroke(start);
          setDrawing({ closed: [], open: openStrokePath(stroke.current) });
          return;
        }
        setDrag({ start, rect: normalize(start, start) });
      }}
      onPointerMove={(event) => {
        // JOCA: anotar-ferramentas
        const geometry = stroke.current;
        if (geometry && drawing) {
          const closed = addStrokePoint(geometry, toContent(event));
          setDrawing({
            closed: closed === null ? drawing.closed : [...drawing.closed, closed],
            open: openStrokePath(geometry),
          });
          return;
        }
        if (drag) setDrag({ ...drag, rect: normalize(drag.start, toContent(event)) });
      }}
      onPointerUp={() => {
        // JOCA: anotar-ferramentas
        if (stroke.current) {
          finishStroke();
          return;
        }
        if (!drag) return;
        setDrag(null);
        if (drag.rect.width >= MIN_ZONE && drag.rect.height >= MIN_ZONE) addZone(drag.rect);
      }}
      onPointerCancel={() => {
        setDrag(null);
        // JOCA: anotar-ferramentas
        stroke.current = null;
        setDrawing(null);
      }}
    >
      <div
        className="pointer-events-none absolute top-0 left-0"
        style={{ transform: `translate(${-box.scrollLeft}px, ${-box.scrollTop}px)` }}
      >
        {/* JOCA: anotar-ferramentas */}
        <svg className="absolute top-0 left-0 overflow-visible" width={1} height={1} aria-hidden>
          {zones.map((zone) =>
            zone.stroke ? (
              <StrokePaths key={zone.id} paths={zone.stroke.paths} width={zone.stroke.width} />
            ) : null,
          )}
          {drawing ? (
            <StrokePaths paths={[...drawing.closed, drawing.open]} width={STROKE_WIDTH} />
          ) : null}
        </svg>
        {zones.map((zone, index) => (
          <div key={zone.id}>
            <div
              className={cn(
                "absolute rounded-sm",
                // JOCA: anotar-ferramentas — num traço, o traço já marca a zona.
                !zone.stroke && "border-2 border-primary bg-primary/10",
              )}
              style={{
                left: zone.rect.x,
                top: zone.rect.y,
                width: zone.rect.width,
                height: zone.rect.height,
              }}
            >
              <span className="absolute -top-2.5 -left-2.5 flex size-5 items-center justify-center rounded-full bg-primary text-2xs font-medium text-primary-foreground">
                {index + 1}
              </span>
              <div className="pointer-events-auto absolute -top-3 -right-3 rounded-full bg-background">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-micro"
                  aria-label={gt`Remove zone ${{ n: index + 1 }}`}
                  onClick={() =>
                    setZones((current) => current.filter((entry) => entry.id !== zone.id))
                  }
                >
                  <XIcon />
                </Button>
              </div>
            </div>
            <div
              className="pointer-events-auto absolute cursor-auto"
              style={{
                left: zone.rect.x,
                top: zone.rect.y + zone.rect.height + 6,
                width: Math.max(220, Math.min(360, zone.rect.width)),
              }}
            >
              <ZoneComment
                index={index}
                zoneId={zone.id}
                comment={zone.comment}
                speechTarget={speechTarget}
                dictations={dictations}
                onChange={(comment) => updateZone(zone.id, { comment })}
                onKeyDown={submitFromNote}
              />
            </div>
          </div>
        ))}
        {drag ? (
          <div
            className="absolute rounded-sm border-2 border-dashed border-primary bg-primary/10"
            style={{
              left: drag.rect.x,
              top: drag.rect.y,
              width: drag.rect.width,
              height: drag.rect.height,
            }}
          />
        ) : null}
      </div>
      <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 cursor-auto items-center gap-2 rounded-lg border border-border/60 bg-popover px-2 py-1.5 text-xs text-popover-foreground shadow-md">
        {/* JOCA: anotar-ferramentas */}
        <ToggleGroup
          aria-label={gt`Annotation tool`}
          value={[tool]}
          onValueChange={(next) => {
            const picked = TOOLS.find((entry) => entry[0] === next[0]);
            if (picked) setTool(picked[0]);
          }}
        >
          {TOOLS.map(([value, label, title]) => (
            <Toggle key={value} value={value} title={title}>
              {label}
            </Toggle>
          ))}
        </ToggleGroup>
        <span className="px-1 whitespace-nowrap text-muted-foreground">
          {empty
            ? gt`Drag to mark a zone`
            : zones.length === 1
              ? gt`1 zone`
              : gt`${{ count: zones.length }} zones`}
        </span>
        <Button type="button" variant="ghost" size="xs" onClick={cancel}>
          {gt`Cancel`}
        </Button>
        <Button
          type="button"
          size="xs"
          disabled={empty || pending || waitingForDictation}
          aria-busy={waitingForDictation || undefined}
          onClick={() => void addToChat()}
        >
          {waitingForDictation ? <Spinner size="xs" aria-hidden /> : null}
          {waitingForDictation ? gt`Waiting for dictation…` : gt`Add to chat`}
        </Button>
      </div>
    </div>,
    document.body,
  );
}

/**
 * O botão de anotar e, quando ligado, a camada por cima do visualizador.
 * `surface` = o elemento que faz scroll ao conteúdo; sem ele usa-se a frame a seguir ao botão (HTML)
 * ou o antepassado que faz scroll (Markdown).
 */
export function JocaAnnotate(props: {
  readonly kind: AnnotateKind;
  readonly name: string;
  readonly surface?: RefObject<HTMLElement | null>;
}) {
  const gt = useGT();
  const anchor = useRef<HTMLDivElement>(null);
  const zonesRef = useRef<ReadonlyArray<AnnotatedZone>>([]);
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  const findViewport = () => {
    if (props.surface) return props.surface.current;
    if (props.kind !== "html") return scrollParent(anchor.current);
    // JOCA: anotar-ferramentas — o vizinho é o contentor das frames (uma por revisão), não a frame.
    const frame = anchor.current?.nextElementSibling;
    return frame instanceof HTMLElement && frame.querySelector("iframe") ? frame : null;
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Opens annotation once when the owner asked for it on the viewer this one replaced (native PDF → PDF.js).
  useEffect(() => {
    if (!consumeAnnotateOnMount(props.kind)) return;
    const element = props.surface?.current ?? null;
    // oxlint-disable-next-line react/set-state-in-effect -- The surface element exists only after the first commit.
    if (element) setViewport(element);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- The request is consumed once, on mount.
  }, []);
  const toggle = (
    <FileSurfaceAction
      label={viewport ? gt`Stop annotating` : gt`Annotate zones`}
      pressed={viewport !== null}
      onPress={() => {
        if (!viewport) {
          setViewport(findViewport());
          return;
        }
        void confirmDiscardZones(zonesRef.current).then((discard) => {
          if (discard) setViewport(null);
        });
      }}
    >
      <SquareDashedMousePointerIcon className="size-3.5" />
    </FileSurfaceAction>
  );
  const overlay = viewport ? (
    <AnnotateOverlay
      kind={props.kind}
      name={props.name}
      viewport={viewport}
      zonesRef={zonesRef}
      onClose={() => setViewport(null)}
    />
  ) : null;
  // Sem barra de ferramentas no Markdown e no HTML: o botão flutua no canto, sem ocupar altura.
  return props.kind === "markdown" || props.kind === "html" ? (
    <FloatingAction ref={anchor} action={toggle}>
      {overlay}
    </FloatingAction>
  ) : (
    <div ref={anchor} className="contents">
      {toggle}
      {overlay}
    </div>
  );
}

function FloatingAction({
  ref,
  action,
  children,
}: {
  readonly ref?: RefObject<HTMLDivElement | null>;
  readonly action: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div
      ref={ref}
      data-joca-annotate-ui=""
      className="pointer-events-none sticky top-2 z-10 flex h-0 justify-end pr-3"
    >
      <div className="pointer-events-auto rounded-lg border border-border/60 bg-background shadow-sm">
        {action}
      </div>
      {children}
    </div>
  );
}

/**
 * Botão de anotar num visualizador que não deixa ler os pixeis (PDF nativo do browser): troca para
 * o visualizador que deixa (`onSwitch`) e abre lá a anotação.
 */
export function JocaAnnotateLauncher(props: {
  readonly kind: AnnotateKind;
  readonly onSwitch: () => void;
}) {
  const gt = useGT();
  return (
    <FloatingAction
      action={
        <FileSurfaceAction
          label={gt`Annotate zones`}
          pressed={false}
          onPress={() => {
            annotateOnMount = { kind: props.kind, at: Date.now() };
            props.onSwitch();
          }}
        >
          <SquareDashedMousePointerIcon className="size-3.5" />
        </FileSurfaceAction>
      }
    />
  );
}

/**
 * A3.3: anotar o stream do browser do servidor (separadores do servidor no desktop e na web).
 * `sessionKey` = o separador; mudar de separador (ou deixar de ser do servidor) fecha a anotação.
 */
export function useJocaStreamAnnotate(input: {
  readonly sessionKey: string | null;
  /** U5: o separador do servidor que a anotação segura. */
  readonly holdTabId: string | null;
  readonly threadRef: ScopedThreadRef;
  readonly url: string;
  readonly surface: RefObject<HTMLElement | null>;
}) {
  const zonesRef = useRef<ReadonlyArray<AnnotatedZone>>([]);
  const [open, setOpen] = useState<{ key: string; viewport: HTMLElement } | null>(null);
  const { sessionKey } = input;
  const active = open !== null && open.key === sessionKey;
  const onPick =
    sessionKey === null
      ? undefined
      : () => {
          if (!active) {
            const viewport = input.surface.current;
            if (viewport) setOpen({ key: sessionKey, viewport });
            return;
          }
          void confirmDiscardZones(zonesRef.current).then((discard) => {
            if (discard) setOpen(null);
          });
        };
  const overlay = active ? (
    <AnnotateOverlay
      kind="stream"
      name={input.url}
      viewport={open.viewport}
      zonesRef={zonesRef}
      threadRef={input.threadRef}
      holdTabId={input.holdTabId}
      onClose={() => setOpen(null)}
    />
  ) : null;
  return { active, onPick, overlay };
}
