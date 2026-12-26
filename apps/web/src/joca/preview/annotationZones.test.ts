import type {
  PreviewAnnotationPayload,
  PreviewAnnotationRect,
  PreviewAnnotationScreenshot,
  PreviewAnnotationSubmissionResult,
  PreviewAnnotationZone,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { splitPreviewAnnotationZones } from "./annotationZones";

const shot = (name: string, cropRect: PreviewAnnotationRect): PreviewAnnotationScreenshot => ({
  dataUrl: `data:image/png;base64,${name}`,
  width: cropRect.width,
  height: cropRect.height,
  cropRect,
});

const pageRect = { x: 0, y: 0, width: 1200, height: 800 };
const headerRect = { x: 0, y: 0, width: 600, height: 100 };
const footerRect = { x: 0, y: 700, width: 600, height: 100 };

const zone = (
  id: string,
  rect: PreviewAnnotationRect,
  comment: string,
  screenshot: PreviewAnnotationScreenshot | null = shot(id, rect),
): PreviewAnnotationZone => ({ id, rect, comment, screenshot });

const annotation = (
  overrides: Partial<PreviewAnnotationPayload> = {},
): PreviewAnnotationPayload => ({
  id: "annotation_1",
  pageUrl: "http://localhost:3000",
  pageTitle: "Example",
  comment: "",
  elements: [],
  regions: [],
  strokes: [],
  styleChanges: [],
  screenshot: shot("page", pageRect),
  createdAt: "2026-11-14T00:00:00.000Z",
  ...overrides,
});

const submit = (
  payload: PreviewAnnotationPayload,
  submission: PreviewAnnotationSubmissionResult["submission"] = "attach",
): PreviewAnnotationSubmissionResult => ({ annotation: payload, submission });

describe("splitPreviewAnnotationZones", () => {
  it.each([
    ["a region", annotation({ comment: "Tighten", regions: [{ id: "r1", rect: headerRect }] })],
    ["only a comment", annotation({ comment: "Whole page feels slow" })],
    ["an empty zone list", annotation({ comment: "Whole page feels slow", zones: [] })],
  ])("passes a payload with %s and no zones through as the T3 sends it", (_case, payload) => {
    const { zones: _zones, ...withoutZones } = payload;
    const result = submit(withoutZones, "send");

    expect(splitPreviewAnnotationZones(submit(payload, "send"))).toEqual({
      extras: [],
      primary: result,
      sendDowngraded: false,
    });
  });

  it("gives each zone its own crop and comment, in zone order, before the rest", () => {
    const result = submit(
      annotation({
        comment: "And check the spacing overall",
        regions: [
          { id: "in-header", rect: { x: 10, y: 10, width: 50, height: 20 } },
          { id: "elsewhere", rect: { x: 900, y: 400, width: 50, height: 20 } },
        ],
        zones: [zone("z1", headerRect, " Bigger logo "), zone("z2", footerRect, "Fix the links")],
      }),
    );

    const split = splitPreviewAnnotationZones(result);

    expect(
      split.extras.map(({ annotation: part }) => ({
        id: part.id,
        comment: part.comment,
        screenshot: part.screenshot,
        regions: part.regions.map((region) => region.id),
      })),
    ).toEqual([
      {
        id: "annotation_1-zone-1",
        comment: "Bigger logo",
        screenshot: shot("z1", headerRect),
        regions: ["in-header"],
      },
      {
        id: "annotation_1-zone-2",
        comment: "Fix the links",
        screenshot: shot("z2", footerRect),
        regions: [],
      },
    ]);
    expect(split.primary.annotation).toMatchObject({
      id: "annotation_1",
      comment: "And check the spacing overall",
      regions: [{ id: "elsewhere" }],
      screenshot: shot("page", pageRect),
    });
    // The zones are spent here: no part carries them on to be split again.
    for (const part of [...split.extras, split.primary]) {
      expect(part.annotation).not.toHaveProperty("zones");
      expect(part.submission).toBe("attach");
    }
  });

  it("attaches several zones instead of sending only one of them", () => {
    const result = submit(
      annotation({ zones: [zone("z1", headerRect, "One"), zone("z2", footerRect, "Two")] }),
      "send",
    );

    const split = splitPreviewAnnotationZones(result);

    expect(split.sendDowngraded).toBe(true);
    expect([...split.extras, split.primary].map((part) => part.submission)).toEqual([
      "attach",
      "attach",
    ]);
  });

  it("keeps a zone without a crop, with its comment, flagged as a failed screenshot", () => {
    const result = submit(
      annotation({
        zones: [zone("z1", headerRect, "Visible"), zone("z2", footerRect, "Off screen", null)],
      }),
    );

    const split = splitPreviewAnnotationZones(result);

    expect(split.extras).toHaveLength(1);
    expect(split.extras[0]?.screenshotFailed).toBeUndefined();
    expect(split.primary).toMatchObject({
      annotation: { id: "annotation_1-zone-2", comment: "Off screen", screenshot: null },
      screenshotFailed: true,
    });
  });

  it("gives the editor comment to the zones left without one when nothing else is annotated", () => {
    const result = submit(
      annotation({
        comment: "Too cramped",
        zones: [zone("z1", headerRect, ""), zone("z2", footerRect, "Own words")],
      }),
    );

    const split = splitPreviewAnnotationZones(result);

    expect([...split.extras, split.primary].map((part) => part.annotation.comment)).toEqual([
      "Too cramped",
      "Own words",
    ]);
  });
});
