import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { openJocaScreenPicker, SeletorAberto } from "./SeletorAberto";

function Composer() {
  return (
    <button
      type="button"
      onClick={() =>
        openJocaScreenPicker({
          environmentId: EnvironmentId.make("env"),
          threadId: ThreadId.make("thread"),
          threadTitle: "Chat",
        })
      }
    >
      Record
    </button>
  );
}

it("keeps the picker open when the composer rebuilds its buttons", async () => {
  await using screen = await render(
    <>
      <Composer key="answering" />
      <SeletorAberto />
    </>,
  );
  await screen.getByRole("button", { name: "Record" }).click();
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await screen.rerender(
    <>
      <Composer key="done" />
      <SeletorAberto />
    </>,
  );
  await expect.element(page.getByRole("dialog")).toBeVisible();
});
