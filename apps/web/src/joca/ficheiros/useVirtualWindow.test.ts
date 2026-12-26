import { describe, expect, it } from "vite-plus/test";

import { computeVirtualWindow } from "./useVirtualWindow";

describe("computeVirtualWindow", () => {
  it("renders only a small bounded slice for a 10,000-file list", () => {
    const windowSlice = computeVirtualWindow({
      itemCount: 10_000,
      scrollTop: 32_000,
      viewportHeight: 640,
      rowHeight: 32,
      columns: 1,
      overscanRows: 8,
    });

    expect(windowSlice.totalHeight).toBe(320_000);
    expect(windowSlice.startIndex).toBe(992);
    expect(windowSlice.endIndex).toBe(1028);
    expect(windowSlice.endIndex - windowSlice.startIndex).toBeLessThan(50);
  });

  it("virtualizes multi-column icon grids cleanly for 10,000 items", () => {
    const windowSlice = computeVirtualWindow({
      itemCount: 10_000,
      scrollTop: 1160,
      viewportHeight: 580,
      rowHeight: 116,
      columns: 5,
      overscanRows: 2,
    });

    expect(windowSlice.totalRows).toBe(2000);
    expect(windowSlice.startRow).toBe(8);
    expect(windowSlice.startIndex).toBe(40);
    expect(windowSlice.endIndex).toBe(85);
    expect(windowSlice.offsetTop).toBe(8 * 116);
  });
});
