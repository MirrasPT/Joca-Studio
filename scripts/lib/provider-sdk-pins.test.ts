// oxlint-disable-next-line effecttsgo/node-builtin-import -- compares two files of this checkout.
import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";

import { PROVIDER_SDK_PINS_PATH, renderProviderSdkPins } from "./provider-sdk-pins.ts";

it("the SDK downloads the app carries are the ones pnpm-lock.yaml pins", () => {
  // Behind? Run `node scripts/lib/provider-sdk-pins.ts`.
  expect(NodeFS.readFileSync(PROVIDER_SDK_PINS_PATH, "utf8").replaceAll("\r\n", "\n")).toBe(
    renderProviderSdkPins(),
  );
});
