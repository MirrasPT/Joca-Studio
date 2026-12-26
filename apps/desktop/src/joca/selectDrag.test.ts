import { expect, it } from "vite-plus/test";

import { isSelectDrag } from "./selectDrag.ts";

it("treats a press that moved less than 8 px on either side as a click", () => {
  expect(isSelectDrag({ x: 10, y: 10, width: 0, height: 0 })).toBe(false);
  expect(isSelectDrag({ x: 10, y: 10, width: 7, height: 40 })).toBe(false);
  expect(isSelectDrag({ x: 10, y: 10, width: 40, height: 7 })).toBe(false);
  expect(isSelectDrag({ x: 10, y: 10, width: 8, height: 8 })).toBe(true);
});
