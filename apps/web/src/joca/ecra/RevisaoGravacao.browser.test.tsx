import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { RevisaoGravacao } from "./RevisaoGravacao";

it("Esc does not delete the recording under review", async () => {
  const onDelete = vi.fn();
  await using _screen = await render(
    <RevisaoGravacao
      capture={{
        sessionId: "scr_esc",
        mimeType: "video/webm",
        durationMs: 4000,
        width: 640,
        height: 360,
        timeline: { width: 640, height: 360, durationMs: 4000, samples: [], clicks: [] },
        previewUrl: "",
        videoBlob: new Blob(["v"]),
        desktopBacked: false,
      }}
      defaultPolicy="local"
      words={[]}
      initialTranscript=""
      sending={false}
      onSend={vi.fn()}
      onDelete={onDelete}
    />,
  );
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  expect(onDelete).not.toHaveBeenCalled();
  (page.getByRole("button", { name: "Delete" }).element() as HTMLElement).click();
  expect(onDelete).toHaveBeenCalledOnce();
});

const captureOf = (durationMs: number) => ({
  sessionId: `scr_${durationMs}`,
  mimeType: "video/webm",
  durationMs,
  width: 640,
  height: 360,
  timeline: { width: 640, height: 360, durationMs, samples: [], clicks: [] },
  previewUrl: "",
  videoBlob: new Blob(["v"]),
  desktopBacked: false,
});

/** The dialog's backdrop takes real clicks in this harness. */
const press = (name: string) =>
  (page.getByRole("button", { name }).element() as HTMLElement).click();

/** Moves a slider the way a drag does, so React hears it. */
function drag(index: number, value: number) {
  const slider = document.querySelectorAll<HTMLInputElement>('input[type="range"]')[index]!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
    slider,
    String(value),
  );
  slider.dispatchEvent(new Event("input", { bubbles: true }));
}

it("cuts the corrected text along with the video", async () => {
  const onSend = vi.fn();
  const heard = "A senha é tigre Abre o GitHub";
  const times = [200, 300, 700, 800, 3000, 3300, 3400];
  await using _screen = await render(
    <RevisaoGravacao
      capture={captureOf(6000)}
      defaultPolicy="local"
      words={heard
        .split(" ")
        .map((palavra, i) => ({ palavra, t0Ms: times[i]!, t1Ms: times[i]! + 100 }))}
      initialTranscript={heard}
      sending={false}
      onSend={onSend}
      onDelete={vi.fn()}
    />,
  );
  const box = page.getByRole("textbox", { name: "Transcript" });
  await userEvent.fill(box, `${heard}.`);
  drag(0, 2000);
  await expect.element(box).toHaveValue("Abre o GitHub.");
  // A correction made after the cut must not bring back what was cut.
  await userEvent.fill(box, "Abre o GitHub já.");
  await expect.element(box).toHaveValue("Abre o GitHub já.");
  press("Send");
  expect(onSend).toHaveBeenCalledWith(
    expect.objectContaining({ trimStartMs: 2000, editedTranscript: "Abre o GitHub já." }),
  );
  drag(0, 0);
  await expect.element(box).toHaveValue("A senha é tigre Abre o GitHub já.");
});

it("holds typed text back until the words have their times", async () => {
  await using _screen = await render(
    <RevisaoGravacao
      capture={captureOf(5000)}
      defaultPolicy="local"
      words={[]}
      initialTranscript=""
      transcription="running"
      sending={false}
      onSend={vi.fn()}
      onDelete={vi.fn()}
    />,
  );
  const send = page.getByRole("button", { name: "Send" });
  await expect.element(send).toBeEnabled();
  await userEvent.fill(page.getByRole("textbox", { name: "Transcript" }), "Abre o GitHub");
  await expect.element(send).toBeDisabled();
});

it("sends no end for a recording whose end was not moved", async () => {
  const onSend = vi.fn();
  await using _screen = await render(
    <RevisaoGravacao
      capture={captureOf(3303)}
      defaultPolicy="local"
      words={[]}
      initialTranscript=""
      sending={false}
      onSend={onSend}
      onDelete={vi.fn()}
    />,
  );
  press("Send");
  // The slider's last step is short of the end: that is not a cut either.
  drag(1, 3000);
  press("Send");
  expect(onSend.mock.calls.map(([options]) => options.trimEndMs)).toEqual([null, null]);
});

it("says which computer turns the voice into text", async () => {
  await using _screen = await render(
    <RevisaoGravacao
      capture={captureOf(5000)}
      defaultPolicy="antigravity"
      words={[]}
      initialTranscript=""
      sending={false}
      onSend={vi.fn()}
      onDelete={vi.fn()}
    />,
  );
  // With the chat on another machine, the voice goes to it: "this computer" would be a lie.
  await expect
    .element(page.getByText(/the computer where the chat runs turns it into text/))
    .toBeVisible();
});
