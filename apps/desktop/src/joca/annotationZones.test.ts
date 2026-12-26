import type {
  PreviewAnnotationPayload,
  PreviewAnnotationRect,
  PreviewAnnotationScreenshot,
  PreviewAnnotationSubmissionResult,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  cropAnnotationZones,
  readAnnotationZones,
  withAnnotationZones,
} from "./annotationZones.ts";

const headerRect = { x: 0, y: 0, width: 600, height: 100 };
const footerRect = { x: 0, y: 700, width: 600, height: 100 };

const shot = (cropRect: PreviewAnnotationRect): PreviewAnnotationScreenshot => ({
  dataUrl: `data:image/png;base64,${cropRect.y}`,
  width: cropRect.width,
  height: cropRect.height,
  cropRect,
});

const annotation: PreviewAnnotationPayload = {
  id: "annotation_1",
  pageUrl: "http://localhost:3000",
  pageTitle: "Example",
  comment: "General",
  elements: [],
  regions: [],
  strokes: [],
  styleChanges: [],
  screenshot: null,
  createdAt: "2026-11-14T00:00:00.000Z",
};

describe("readAnnotationZones", () => {
  it("reads nothing from a payload without zones", () => {
    expect(readAnnotationZones({ ...annotation })).toEqual([]);
    expect(readAnnotationZones({ ...annotation, zones: "z1" })).toEqual([]);
    expect(readAnnotationZones(null)).toEqual([]);
  });

  it("keeps well-formed zones and never trusts a screenshot from the guest", () => {
    const zones = readAnnotationZones({
      zones: [
        { id: "z1", rect: headerRect, comment: "Bigger logo", screenshot: shot(headerRect) },
        { id: "no-comment", rect: headerRect },
        { id: 7, rect: headerRect, comment: "id is not a string" },
        { id: "no-rect", comment: "" },
        { id: "flat", rect: { ...headerRect, height: 0 }, comment: "" },
        { id: "nan", rect: { ...headerRect, x: Number.NaN }, comment: "" },
        { id: "z2", rect: { ...footerRect, extra: true }, comment: "" },
        null,
      ],
    });

    expect(zones).toEqual([
      { id: "z1", rect: headerRect, comment: "Bigger logo", screenshot: null },
      { id: "z2", rect: footerRect, comment: "", screenshot: null },
    ]);
  });
});

describe("cropAnnotationZones", () => {
  it("crops each zone from its own rect and keeps a zone the crop could not cover", () => {
    const zones = readAnnotationZones({
      zones: [
        { id: "z1", rect: headerRect, comment: "Visible" },
        { id: "z2", rect: footerRect, comment: "Off screen" },
      ],
    });

    const cropped = cropAnnotationZones(zones, (rect) => (rect.y === 0 ? shot(rect) : null));

    expect(cropped).toEqual([
      { id: "z1", rect: headerRect, comment: "Visible", screenshot: shot(headerRect) },
      { id: "z2", rect: footerRect, comment: "Off screen", screenshot: null },
    ]);
  });
});

describe("withAnnotationZones", () => {
  const guestZone = { id: "raw", rect: headerRect, comment: "raw", screenshot: shot(headerRect) };
  const fromGuest: PreviewAnnotationSubmissionResult = {
    annotation: { ...annotation, zones: [guestZone] },
    submission: "attach",
  };

  it("replaces the guest's zones with the normalized, cropped ones", () => {
    const zone = { id: "z1", rect: footerRect, comment: "Fix", screenshot: shot(footerRect) };

    expect(withAnnotationZones(fromGuest, [zone])).toEqual({
      annotation: { ...annotation, zones: [zone] },
      submission: "attach",
    });
    expect(fromGuest.annotation.zones).toEqual([guestZone]);
  });

  it("sends a payload without zones exactly as the T3 does", () => {
    const result = withAnnotationZones(fromGuest, []);

    expect(result).toEqual({ annotation, submission: "attach" });
    expect(result.annotation).not.toHaveProperty("zones");
  });
});
