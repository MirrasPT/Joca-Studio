import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useRef } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { JocaAnnotate } from "./JocaAnnotate";

const mocks = vi.hoisted(() => ({
  phase: "idle" as VoiceInputState["phase"],
  stop: vi.fn(),
  confirm: vi.fn(async () => false),
}));

vi.mock("~/speech/useTextFieldSpeech", () => ({
  useTextFieldSpeech: () => ({
    state: { phase: mocks.phase, error: null, errorAction: null },
    freezesEditor: false,
    stop: mocks.stop,
  }),
  TextFieldSpeechControls: () => null,
}));
vi.mock("~/hooks/useThreadRouteTarget", () => ({
  useThreadRouteTarget: () => ({
    kind: "server",
    threadRef: scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-1")),
  }),
}));
vi.mock("~/state/entities", () => ({ useThreadShell: () => ({ projectId: "project-1" }) }));
vi.mock("~/joca/preview/annotationHold", () => ({ beginAnnotationHold: () => () => {} }));
vi.mock("~/confirmDialog", () => ({ requestConfirmDialog: mocks.confirm }));
vi.mock("./send", () => ({ addZonesToComposer: vi.fn(() => 0) }));
vi.mock("./capture", () => ({
  canCaptureWindow: () => false,
  captureZone: async () => null,
  captureWindowZone: async () => null,
  drawStrokeOnCapture: async (capture: unknown) => capture,
  zoneText: () => "",
}));

function setup(phase: VoiceInputState["phase"]) {
  mocks.phase = phase;
  mocks.stop.mockClear();
  mocks.confirm.mockClear();
}

function Viewer() {
  const surface = useRef<HTMLDivElement>(null);
  return (
    <div>
      <JocaAnnotate kind="image" name="shot.png" surface={surface} />
      <div ref={surface} style={{ width: 400, height: 300, overflow: "auto" }} />
    </div>
  );
}

async function openWithCommentedZone() {
  await using stack = new AsyncDisposableStack();
  const screen = stack.use(await render(<Viewer />));
  await userEvent.click(screen.getByRole("button", { name: "Annotate zones" }));
  const layer = document.querySelector<HTMLElement>(".cursor-crosshair");
  if (!layer) throw new Error("annotation layer not found");
  const { left, top } = layer.getBoundingClientRect();
  const press = (type: string, x: number, y: number) =>
    layer.dispatchEvent(
      new PointerEvent(type, {
        button: 0,
        pointerId: 1,
        pointerType: "mouse",
        clientX: left + x,
        clientY: top + y,
        bubbles: true,
      }),
    );
  // Each event renders before the next, as a real drag does.
  await act(() => press("pointerdown", 20, 20));
  await act(() => press("pointermove", 120, 90));
  await act(() => press("pointerup", 120, 90));
  const note = page.getByRole("textbox", { name: "Comment for zone 1" });
  await userEvent.fill(note, "Crop tighter");
  const environment = stack.move();
  return Object.assign(screen, {
    [Symbol.asyncDispose]: () => environment.disposeAsync(),
    note,
  });
}

// JOCA: U5
describe("JocaAnnotate with a dictating note", () => {
  it("lets Escape go to the dictation instead of asking to discard the zones", async () => {
    setup("recording");
    await using screen = await openWithCommentedZone();

    await userEvent.keyboard("{Escape}");
    expect(mocks.confirm).not.toHaveBeenCalled();
    await expect.element(screen.note).toBeInTheDocument();
  });

  it("asks before discarding commented zones when no note is dictating", async () => {
    setup("idle");
    await using _screen = await openWithCommentedZone();

    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce());
  });

  it("finishes the dictation and shows the send as busy while it lands", async () => {
    setup("recording");
    await using _screen = await openWithCommentedZone();

    await userEvent.click(page.getByRole("button", { name: "Add to chat" }));
    expect(mocks.stop).toHaveBeenCalledOnce();
    const busy = page.getByRole("button", { name: "Waiting for dictation…" });
    await expect.element(busy).toBeDisabled();
    await expect.element(busy).toHaveAttribute("aria-busy", "true");
  });
});

// JOCA: anotar-ferramentas
describe("JocaAnnotate tools", () => {
  async function openLayer(viewer = <Viewer />) {
    await using stack = new AsyncDisposableStack();
    const screen = stack.use(await render(viewer));
    await userEvent.click(screen.getByRole("button", { name: "Annotate zones" }));
    const layer = document.querySelector<HTMLElement>(".cursor-crosshair");
    if (!layer) throw new Error("annotation layer not found");
    const { left, top } = layer.getBoundingClientRect();
    const press = (type: string, x: number, y: number) =>
      act(() =>
        layer.dispatchEvent(
          new PointerEvent(type, {
            button: 0,
            pointerId: 1,
            pointerType: "mouse",
            clientX: left + x,
            clientY: top + y,
            bubbles: true,
          }),
        ),
      );
    const environment = stack.move();
    return Object.assign(screen, {
      [Symbol.asyncDispose]: () => environment.disposeAsync(),
      layer,
      press,
    });
  }

  it("draws a freehand stroke as a zone with its own note", async () => {
    setup("idle");
    await using screen = await openLayer();
    await userEvent.click(page.getByRole("button", { name: "Draw" }));

    await screen.press("pointerdown", 30, 30);
    await screen.press("pointermove", 60, 50);
    await screen.press("pointermove", 90, 40);
    await screen.press("pointerup", 90, 40);

    await expect.element(page.getByRole("textbox", { name: "Comment for zone 1" })).toBeVisible();
    expect(screen.layer.querySelectorAll("svg path").length).toBeGreaterThan(0);
  });

  it("erases the zone under the pointer", async () => {
    setup("idle");
    await using screen = await openLayer();
    await screen.press("pointerdown", 20, 20);
    await screen.press("pointermove", 120, 90);
    await screen.press("pointerup", 120, 90);
    const note = page.getByRole("textbox", { name: "Comment for zone 1" });
    await expect.element(note).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Erase" }));
    await screen.press("pointerdown", 60, 60);

    await expect.element(note).not.toBeInTheDocument();
  });

  it("adds the zones to the chat on Enter in a note, as the browser editor does", async () => {
    setup("idle");
    const { addZonesToComposer } = await import("./send");
    vi.mocked(addZonesToComposer).mockClear();
    await using screen = await openLayer();
    await screen.press("pointerdown", 20, 20);
    await screen.press("pointermove", 120, 90);
    await screen.press("pointerup", 120, 90);
    const note = page.getByRole("textbox", { name: "Comment for zone 1" });
    await userEvent.fill(note, "Crop tighter");

    await userEvent.type(note, "{Shift>}{Enter}{/Shift}");
    expect(addZonesToComposer).not.toHaveBeenCalled();
    await userEvent.type(note, "{Enter}");

    await vi.waitFor(() => expect(addZonesToComposer).toHaveBeenCalledOnce());
  });

  it("opens over an HTML file, whose frames sit in a container", async () => {
    setup("idle");
    await using _screen = await openLayer(
      <div>
        <JocaAnnotate kind="html" name="page.html" />
        <div style={{ position: "relative", width: 400, height: 300 }}>
          <iframe title="page.html" sandbox="" />
        </div>
      </div>,
    );

    await expect.element(page.getByText("Drag to mark a zone")).toBeVisible();
  });
});
