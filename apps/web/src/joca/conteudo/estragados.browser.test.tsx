import { expect, it } from "vite-plus/test";

import { BinaryFilePreview } from "~/components/files/BinaryFilePreview";
import { OfficeFilePreview } from "~/components/files/OfficeFilePreview";

import { render, stubGlobal } from "../../../test/render";

const address = "https://files.test/api/assets/x/file";
/** A ZIP signature and then nothing a reader can use. */
const broken = () => new Uint8Array([0x50, 0x4b, 3, 4, ...Array.from({ length: 400 }, () => 7)]);

const viewer = (name: string, sizeBytes?: number) => {
  const extension = name.split(".").at(-1);
  if (extension === "docx" || extension === "xlsx" || extension === "pptx") {
    return (
      <OfficeFilePreview
        src={address}
        name={name}
        kind={extension}
        {...(sizeBytes ? { sizeBytes } : {})}
      />
    );
  }
  return <BinaryFilePreview src={address} name={name} kind="archive" />;
};

it.each(["report.docx", "accounts.xlsx", "talk.pptx", "photos.zip"])(
  "says that a broken %s cannot be shown",
  async (name) => {
    using _fetch = stubGlobal("fetch", async () => new Response(broken()));
    await using screen = await render(viewer(name));
    await expect.element(screen.getByRole("alert")).toBeVisible();
  },
);

it("asks before it downloads a huge document", async () => {
  let downloads = 0;
  using _fetch = stubGlobal("fetch", async () => {
    downloads += 1;
    return new Response(broken());
  });
  await using screen = await render(viewer("report.docx", 900 * 1024 * 1024));
  await expect.element(screen.getByRole("button", { name: "Load anyway" })).toBeVisible();
  expect(downloads).toBe(0);
});
