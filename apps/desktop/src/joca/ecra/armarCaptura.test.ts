import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  armScreenCaptureSource,
  clearArmedScreenCaptureSource,
  matchAndConsumeArmedSourceId,
  type DisplayMediaFrameIdentity,
} from "./armarCaptura.ts";

afterEach(() => {
  clearArmedScreenCaptureSource();
});

const mainFrame: DisplayMediaFrameIdentity = {
  frameTreeNodeId: 10,
  processId: 100,
  routingId: 1,
  parent: null,
};

const chatHtmlIframe: DisplayMediaFrameIdentity = {
  frameTreeNodeId: 11,
  processId: 101,
  routingId: 2,
  parent: mainFrame,
};

const otherMainFrame: DisplayMediaFrameIdentity = {
  frameTreeNodeId: 20,
  processId: 200,
  routingId: 5,
  parent: null,
};

describe("armarCaptura frame authorization", () => {
  it("refuses arming from a subframe", () => {
    expect(armScreenCaptureSource("window:1:0", chatHtmlIframe, mainFrame, 1000)).toBe(false);
    expect(matchAndConsumeArmedSourceId(mainFrame, 1500)).toBeNull();
  });

  it("rejects subframes and other windows WITHOUT consuming the main window grant", () => {
    expect(armScreenCaptureSource("window:42:0", mainFrame, mainFrame, 1000)).toBe(true);

    // An inline HTML iframe in the chat tries to steal the screen capture.
    expect(matchAndConsumeArmedSourceId(chatHtmlIframe, 2000)).toBeNull();
    // Another window tries to steal it.
    expect(matchAndConsumeArmedSourceId(otherMainFrame, 2500)).toBeNull();
    // Null frame is also rejected without consuming.
    expect(matchAndConsumeArmedSourceId(null, 2600)).toBeNull();

    // The legitimate main window still receives its one-shot grant.
    expect(matchAndConsumeArmedSourceId(mainFrame, 3000)).toBe("window:42:0");
    // Second attempt is rejected because the grant was one-shot.
    expect(matchAndConsumeArmedSourceId(mainFrame, 3100)).toBeNull();
  });

  it("expires grants after 15 seconds", () => {
    expect(armScreenCaptureSource("window:42:0", mainFrame, mainFrame, 1000)).toBe(true);
    expect(matchAndConsumeArmedSourceId(mainFrame, 17_000)).toBeNull();
  });
});
