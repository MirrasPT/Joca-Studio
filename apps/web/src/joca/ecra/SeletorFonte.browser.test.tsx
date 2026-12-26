import type { JocaScreenVideoTool } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { SeletorFonte } from "./SeletorFonte";

const missing: JocaScreenVideoTool = {
  state: "missing",
  totalBytes: 53_738_496,
  downloadedBytes: 0,
  problem: null,
};

function picker(over: Partial<Parameters<typeof SeletorFonte>[0]> = {}) {
  return (
    <SeletorFonte
      open
      onOpenChange={vi.fn()}
      cloudNotice={null}
      onAckCloudNotice={vi.fn()}
      videoTool={null}
      onChangeVideoTool={vi.fn()}
      drafts={[]}
      onChoose={vi.fn()}
      onRecoverDraft={vi.fn()}
      onDiscardDraft={vi.fn()}
      {...over}
    />
  );
}

function withSources() {
  const source = (id: string, kind: "screen" | "window", name: string) => ({
    id,
    kind,
    name,
    bounds: { x: 0, y: 0, width: 800, height: 600 },
  });
  Object.defineProperty(globalThis, "jocaDesktop", {
    configurable: true,
    value: {
      ecra: {
        choose: async () => ({
          sources: [
            source("s1", "screen", "Main screen"),
            source("s2", "screen", "Other"),
            source("w1", "window", "Notes"),
          ],
          region: null,
        }),
      },
    },
  });
  return { [Symbol.dispose]: () => Reflect.deleteProperty(globalThis, "jocaDesktop") };
}

it("records only what the person picked in the tab on screen", async () => {
  using _sources = withSources();
  const onChoose = vi.fn();
  await using _screen = await render(picker({ onChoose }));
  const start = page.getByRole("button", { name: "Start recording" });
  await expect.element(start).toBeDisabled();
  await page.getByRole("button", { name: "Screen 1" }).click();
  await expect.element(start).toBeEnabled();
  await page.getByRole("button", { name: "Window", exact: true }).click();
  await expect.element(start).toBeDisabled();
  await page.getByRole("button", { name: "Notes" }).click();
  (start.element() as HTMLElement).click();
  expect(onChoose).toHaveBeenCalledWith(expect.objectContaining({ sourceId: "w1" }));
});

it("offers FFmpeg with its size, and Not now still records", async () => {
  using _sources = withSources();
  const onChangeVideoTool = vi.fn();
  await using _screen = await render(picker({ videoTool: missing, onChangeVideoTool }));
  await page.getByRole("button", { name: /^Download \(51.2 MB\)$/ }).click();
  expect(onChangeVideoTool).toHaveBeenCalledWith("download");
  await page.getByRole("button", { name: "Not now" }).click();
  await expect.element(page.getByRole("button", { name: "Not now" })).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Screen 1" }).click();
  await expect.element(page.getByRole("button", { name: "Start recording" })).toBeEnabled();
});

it("waits for the person to answer what goes to Google", async () => {
  using _sources = withSources();
  const onAckCloudNotice = vi.fn();
  await using _screen = await render(
    picker({ cloudNotice: "gemini-if-connected", onAckCloudNotice }),
  );
  await expect.element(page.getByText(/video without sound/)).toBeVisible();
  await page.getByRole("button", { name: "Screen 1" }).click();
  await expect.element(page.getByRole("button", { name: "Start recording" })).toBeDisabled();
  await page.getByRole("button", { name: "Use only this computer" }).click();
  expect(onAckCloudNotice).toHaveBeenCalledWith("local");
});
