import { describe, expect, it } from "vite-plus/test";

import {
  getJocaScreenSelection,
  publishJocaScreenMoment,
  publishJocaScreenSelection,
  subscribeJocaScreenMoment,
  subscribeJocaScreenSelection,
} from "./joca-ecra.ts";

describe("joca-ecra shared selection and moment events", () => {
  it("broadcasts selectionChanged and normalized moment events for Recording and Live", () => {
    const selections: Array<string | null> = [];
    const moments: Array<number> = [];
    const stopSel = subscribeJocaScreenSelection((sel) => selections.push(sel?.sessionId ?? null));
    const stopMom = subscribeJocaScreenMoment((mom) => moments.push(mom.atMs));

    publishJocaScreenSelection({
      sessionId: "scr_live_1",
      surfaceId: "screen:0",
      kind: "screen",
      label: "Display 1",
      region: { x: 0, y: 0, width: 1920, height: 1080 },
      scale: 1,
      revision: 1,
    });
    expect(getJocaScreenSelection()?.sessionId).toBe("scr_live_1");

    publishJocaScreenMoment({
      sessionId: "scr_live_1",
      atMs: 4200,
      frameRef: "att-full-1",
      cropRef: "att-crop-1",
      x: 0.5,
      y: 0.25,
    });

    publishJocaScreenSelection(null);
    stopSel();
    stopMom();

    expect(selections).toEqual(["scr_live_1", null]);
    expect(moments).toEqual([4200]);
    expect(getJocaScreenSelection()).toBeNull();
  });
});
