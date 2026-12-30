// oxlint-disable effecttsgo/node-builtin-import -- temp directory setup/teardown for draft store persistence tests
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { ScreenDraftStore } from "./armazenamento.ts";

const tempDirs: Array<string> = [];

function makeTempDir(): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "joca-ecra-draft-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

describe("ScreenDraftStore crash recovery and bounded-memory streaming", () => {
  it("recovers an interrupted recording after an abrupt kill before finalize", () => {
    const root = makeTempDir();
    const beforeCrash = new ScreenDraftStore(root);

    beforeCrash.startDraft({
      sessionId: "scr_crash_test_1",
      threadId: "thread-abc",
      width: 1280,
      height: 720,
      mimeType: "video/webm",
    });

    const chunk1 = Buffer.alloc(64 * 1024, 0xaa);
    const chunk2 = Buffer.alloc(64 * 1024, 0xbb);
    beforeCrash.appendVideoChunk("scr_crash_test_1", chunk1, 2000);
    beforeCrash.appendAudioChunk("scr_crash_test_1", Buffer.alloc(3200, 0x11));
    beforeCrash.appendTimelineEntry("scr_crash_test_1", {
      kind: "sample",
      data: { tMs: 1200, x: 400, y: 250 },
    });
    beforeCrash.appendTimelineEntry("scr_crash_test_1", {
      kind: "click",
      data: { tMs: 1800, x: 410, y: 260, button: "left" },
    });
    beforeCrash.appendVideoChunk("scr_crash_test_1", chunk2, 4000);

    // Simulate a torn NDJSON line left by a SIGKILL mid-write.
    NodeFS.appendFileSync(
      NodePath.join(beforeCrash.sessionDir("scr_crash_test_1"), "timeline.ndjson"),
      '{"kind":"sample","data":{"tMs":39',
    );

    // Simulate restarting the app with a fresh store instance (never called finalizeDraft).
    const afterRestart = new ScreenDraftStore(root);
    const recoverable = afterRestart.listRecoverable();
    expect(recoverable).toHaveLength(1);
    expect(recoverable[0]!.sessionId).toBe("scr_crash_test_1");
    expect(recoverable[0]!.bytes).toBe(128 * 1024);
    expect(recoverable[0]!.durationMs).toBe(4000);
    expect(recoverable[0]!.audioPath).not.toBeNull();
    expect(recoverable[0]!.timelinePath).not.toBeNull();

    const timeline = afterRestart.recoverTimeline("scr_crash_test_1");
    expect(timeline?.samples).toHaveLength(1);
    expect(timeline?.clicks).toHaveLength(1);

    const slice = afterRestart.readFileSlice("scr_crash_test_1", "video", 0, 256 * 1024);
    expect(slice.totalBytes).toBe(128 * 1024);
    expect(slice.nextOffset).toBeNull();
    expect(Buffer.from(slice.dataBase64, "base64").byteLength).toBe(128 * 1024);
  });

  it("streams a 10-minute (300 x 2s chunks) recording to disk with bounded memory", () => {
    const root = makeTempDir();
    const store = new ScreenDraftStore(root);
    store.startDraft({
      sessionId: "scr_ten_min_stream",
      threadId: "thread-long",
      width: 1920,
      height: 1080,
      mimeType: "video/mp4",
    });

    // ~100 KB per 2 s chunk => ~30 MB total for 10 minutes (matching 1080p @ 15fps profile).
    const chunk = Buffer.alloc(100 * 1024, 0x42);
    const heapBefore = process.memoryUsage().heapUsed;
    let lastBytes = 0;

    for (let i = 1; i <= 300; i += 1) {
      const manifest = store.appendVideoChunk("scr_ten_min_stream", chunk, i * 2000);
      lastBytes = manifest.bytes;
    }

    const heapAfter = process.memoryUsage().heapUsed;
    const heapGrowthMb = (heapAfter - heapBefore) / (1024 * 1024);

    expect(lastBytes).toBe(300 * 100 * 1024);
    // Streaming straight to disk must NOT retain the 30 MB recording in JS heap.
    expect(heapGrowthMb).toBeLessThan(20);
  });

  it("keeps a finalized reviewing draft recoverable until explicitly discarded after delivery (point 3)", () => {
    const root = makeTempDir();
    const store = new ScreenDraftStore(root);
    store.startDraft({
      sessionId: "scr_retry_draft",
      threadId: "thread-retry",
      width: 1280,
      height: 720,
      mimeType: "video/webm",
    });
    store.appendVideoChunk("scr_retry_draft", Buffer.alloc(16 * 1024, 0x55), 3500);
    store.finalizeDraft(
      "scr_retry_draft",
      { width: 1280, height: 720, durationMs: 3500, samples: [], clicks: [] },
      "reviewing",
    );

    // Still recoverable if the send fails before server confirmation.
    expect(store.listRecoverable().map((d) => d.sessionId)).toContain("scr_retry_draft");

    // Once the server confirms delivery, discarding removes it from disk and recovery.
    store.discardDraft("scr_retry_draft");
    expect(store.listRecoverable().map((d) => d.sessionId)).not.toContain("scr_retry_draft");
    expect(NodeFS.existsSync(store.sessionDir("scr_retry_draft"))).toBe(false);
  });

  it("recovers a drag once, with the time it was let go", () => {
    const store = new ScreenDraftStore(makeTempDir());
    store.startDraft({
      sessionId: "scr_drag",
      threadId: null,
      width: 1280,
      height: 720,
      mimeType: "video/webm",
    });
    const press = { tMs: 1000, x: 10, y: 10, button: "left" as const };
    store.appendTimelineEntry("scr_drag", { kind: "click", data: press });
    store.appendTimelineEntry("scr_drag", { kind: "click", data: { ...press, upMs: 4000 } });
    expect(store.recoverTimeline("scr_drag")?.clicks).toEqual([{ ...press, upMs: 4000 }]);
  });
});
