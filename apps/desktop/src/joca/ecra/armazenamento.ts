/**
 * Streaming disk storage and crash recovery for in-progress screen recordings.
 * Chunks are flushed straight to disk so 10-minute recordings stay in O(1) memory, and killing
 * the app mid-recording leaves a valid recoverable manifest + video/audio/timeline on disk.
 */
// oxlint-disable effecttsgo/node-builtin-import -- atomic disk streaming and crash-recovery manifest persistence
// oxlint-disable effecttsgo/global-date -- synchronous draft manifest timestamps run at the Electron IPC boundary
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type {
  JocaDesktopRecoverableRecording,
  JocaScreenMouseClick,
  JocaScreenMouseSample,
  JocaScreenTimeline,
} from "@t3tools/contracts";

export interface DraftManifest {
  readonly sessionId: string;
  readonly threadId: string | null;
  readonly width: number;
  readonly height: number;
  readonly mimeType: string;
  readonly videoFile: string;
  readonly audioFile: string;
  readonly durationMs: number;
  readonly bytes: number;
  readonly status: "capturing" | "reviewing" | "finished";
  readonly updatedAt: string;
  /** The screen, window or area that was recorded. */
  readonly label?: string;
}

function safeSessionId(sessionId: string): string | null {
  const trimmed = sessionId.trim();
  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(trimmed)) return null;
  return trimmed;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const tmp = `${filePath}.tmp`;
  NodeFS.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  NodeFS.renameSync(tmp, filePath);
}

export class ScreenDraftStore {
  readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = NodePath.resolve(rootDir);
  }

  sessionDir(sessionId: string): string {
    const safe = safeSessionId(sessionId);
    if (!safe) throw new Error("Invalid screen recording session id.");
    return NodePath.join(this.rootDir, safe);
  }

  startDraft(input: {
    readonly sessionId: string;
    readonly threadId: string | null;
    readonly width: number;
    readonly height: number;
    readonly mimeType: string;
    readonly label?: string;
  }): DraftManifest {
    const dir = this.sessionDir(input.sessionId);
    NodeFS.mkdirSync(dir, { recursive: true });
    const ext = input.mimeType.includes("mp4") ? ".mp4" : ".webm";
    const manifest: DraftManifest = {
      sessionId: input.sessionId,
      threadId: input.threadId,
      width: Math.max(1, Math.round(input.width)),
      height: Math.max(1, Math.round(input.height)),
      mimeType: input.mimeType,
      videoFile: `video${ext}`,
      audioFile: "audio.pcm",
      durationMs: 0,
      bytes: 0,
      status: "capturing",
      updatedAt: new Date().toISOString(),
      ...(input.label ? { label: input.label } : {}),
    };
    writeJsonAtomic(NodePath.join(dir, "manifest.json"), manifest);
    return manifest;
  }

  appendVideoChunk(sessionId: string, bytes: Uint8Array, durationMs: number): DraftManifest {
    const dir = this.sessionDir(sessionId);
    const manifestPath = NodePath.join(dir, "manifest.json");
    const manifest = JSON.parse(NodeFS.readFileSync(manifestPath, "utf8")) as DraftManifest;
    const videoPath = NodePath.join(dir, manifest.videoFile);
    NodeFS.appendFileSync(videoPath, bytes);
    const updated: DraftManifest = {
      ...manifest,
      durationMs: Math.max(manifest.durationMs, Math.round(durationMs)),
      bytes: NodeFS.statSync(videoPath).size,
      updatedAt: new Date().toISOString(),
    };
    writeJsonAtomic(manifestPath, updated);
    return updated;
  }

  appendAudioChunk(sessionId: string, pcm16Bytes: Uint8Array): void {
    const dir = this.sessionDir(sessionId);
    const manifestPath = NodePath.join(dir, "manifest.json");
    if (!NodeFS.existsSync(manifestPath)) return;
    const manifest = JSON.parse(NodeFS.readFileSync(manifestPath, "utf8")) as DraftManifest;
    NodeFS.appendFileSync(NodePath.join(dir, manifest.audioFile), pcm16Bytes);
  }

  appendTimelineEntry(
    sessionId: string,
    entry:
      | { readonly kind: "sample"; readonly data: JocaScreenMouseSample }
      | { readonly kind: "click"; readonly data: JocaScreenMouseClick },
  ): void {
    const dir = this.sessionDir(sessionId);
    if (!NodeFS.existsSync(dir)) return;
    NodeFS.appendFileSync(NodePath.join(dir, "timeline.ndjson"), `${JSON.stringify(entry)}\n`);
  }

  finalizeDraft(
    sessionId: string,
    timeline: JocaScreenTimeline,
    status: "reviewing" | "finished" = "reviewing",
  ): {
    readonly manifest: DraftManifest;
    readonly videoPath: string;
    readonly audioPath: string | null;
    readonly timelinePath: string;
  } {
    const dir = this.sessionDir(sessionId);
    const manifestPath = NodePath.join(dir, "manifest.json");
    const manifest = JSON.parse(NodeFS.readFileSync(manifestPath, "utf8")) as DraftManifest;
    const videoPath = NodePath.join(dir, manifest.videoFile);
    const audioCandidate = NodePath.join(dir, manifest.audioFile);
    const audioPath =
      NodeFS.existsSync(audioCandidate) && NodeFS.statSync(audioCandidate).size > 0
        ? audioCandidate
        : null;
    const timelinePath = NodePath.join(dir, "timeline.json");
    writeJsonAtomic(timelinePath, timeline);
    const updated: DraftManifest = {
      ...manifest,
      durationMs: Math.max(manifest.durationMs, timeline.durationMs),
      bytes: NodeFS.existsSync(videoPath) ? NodeFS.statSync(videoPath).size : manifest.bytes,
      status,
      updatedAt: new Date().toISOString(),
    };
    writeJsonAtomic(manifestPath, updated);
    return { manifest: updated, videoPath, audioPath, timelinePath };
  }

  /** Rebuilds `timeline.json` from incremental `timeline.ndjson` if the app died before finalize. */
  recoverTimeline(sessionId: string): JocaScreenTimeline | null {
    const dir = this.sessionDir(sessionId);
    const manifestPath = NodePath.join(dir, "manifest.json");
    if (!NodeFS.existsSync(manifestPath)) return null;
    const manifest = JSON.parse(NodeFS.readFileSync(manifestPath, "utf8")) as DraftManifest;
    const timelineJsonPath = NodePath.join(dir, "timeline.json");
    if (NodeFS.existsSync(timelineJsonPath)) {
      return JSON.parse(NodeFS.readFileSync(timelineJsonPath, "utf8")) as JocaScreenTimeline;
    }
    const samples: Array<JocaScreenMouseSample> = [];
    const clicks: Array<JocaScreenMouseClick> = [];
    const ndjsonPath = NodePath.join(dir, "timeline.ndjson");
    if (NodeFS.existsSync(ndjsonPath)) {
      const lines = NodeFS.readFileSync(ndjsonPath, "utf8").split("\n");
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const parsed = JSON.parse(line) as
            | { kind: "sample"; data: JocaScreenMouseSample }
            | { kind: "click"; data: JocaScreenMouseClick };
          if (parsed.kind === "sample") samples.push(parsed.data);
          else if (parsed.kind === "click") {
            // A drag is written again when it ends, with the time of the release.
            const press = clicks.findIndex((c) => c.tMs === parsed.data.tMs && !c.mark);
            if (parsed.data.upMs !== undefined && press >= 0) clicks[press] = parsed.data;
            else clicks.push(parsed.data);
          }
        } catch {
          // Ignore a half-written trailing line from a hard process kill.
        }
      }
    }
    const maxSampleMs = samples.at(-1)?.tMs ?? 0;
    const timeline: JocaScreenTimeline = {
      width: manifest.width,
      height: manifest.height,
      durationMs: Math.max(manifest.durationMs, maxSampleMs),
      samples,
      clicks,
    };
    writeJsonAtomic(timelineJsonPath, timeline);
    return timeline;
  }

  listRecoverable(): ReadonlyArray<JocaDesktopRecoverableRecording> {
    if (!NodeFS.existsSync(this.rootDir)) return [];
    const entries = NodeFS.readdirSync(this.rootDir, { withFileTypes: true });
    const out: Array<JocaDesktopRecoverableRecording> = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = NodePath.join(this.rootDir, entry.name);
      const manifestPath = NodePath.join(dir, "manifest.json");
      if (!NodeFS.existsSync(manifestPath)) continue;
      try {
        const manifest = JSON.parse(NodeFS.readFileSync(manifestPath, "utf8")) as DraftManifest;
        if (manifest.status === "finished") continue;
        const videoPath = NodePath.join(dir, manifest.videoFile);
        if (!NodeFS.existsSync(videoPath)) continue;
        const bytes = NodeFS.statSync(videoPath).size;
        if (bytes === 0) continue;
        const audioCandidate = NodePath.join(dir, manifest.audioFile);
        const audioPath =
          NodeFS.existsSync(audioCandidate) && NodeFS.statSync(audioCandidate).size > 0
            ? audioCandidate
            : null;
        this.recoverTimeline(manifest.sessionId);
        const timelinePath = NodePath.join(dir, "timeline.json");
        out.push({
          sessionId: manifest.sessionId,
          threadId: manifest.threadId,
          videoPath,
          audioPath,
          timelinePath: NodeFS.existsSync(timelinePath) ? timelinePath : null,
          durationMs: manifest.durationMs,
          width: manifest.width,
          height: manifest.height,
          bytes,
          mimeType: manifest.mimeType,
          updatedAt: manifest.updatedAt as JocaDesktopRecoverableRecording["updatedAt"],
          ...(manifest.label ? { label: manifest.label } : {}),
        });
      } catch {
        // Skip corrupt directories without blocking other recoverable drafts.
      }
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  readFileSlice(
    sessionId: string,
    kind: "video" | "audio" | "timeline",
    offset: number,
    length: number,
  ): {
    readonly dataBase64: string;
    readonly nextOffset: number | null;
    readonly totalBytes: number;
  } {
    const dir = this.sessionDir(sessionId);
    const manifest = JSON.parse(
      NodeFS.readFileSync(NodePath.join(dir, "manifest.json"), "utf8"),
    ) as DraftManifest;
    const filePath =
      kind === "video"
        ? NodePath.join(dir, manifest.videoFile)
        : kind === "audio"
          ? NodePath.join(dir, manifest.audioFile)
          : NodePath.join(dir, "timeline.json");
    const totalBytes = NodeFS.statSync(filePath).size;
    const safeOffset = Math.max(0, Math.min(totalBytes, offset));
    const readLen = Math.max(0, Math.min(length, totalBytes - safeOffset));
    const buf = Buffer.alloc(readLen);
    if (readLen > 0) {
      const fd = NodeFS.openSync(filePath, "r");
      try {
        NodeFS.readSync(fd, buf, 0, readLen, safeOffset);
      } finally {
        NodeFS.closeSync(fd);
      }
    }
    const nextOffset = safeOffset + readLen < totalBytes ? safeOffset + readLen : null;
    return { dataBase64: buf.toString("base64"), nextOffset, totalBytes };
  }

  discardDraft(sessionId: string): boolean {
    const dir = this.sessionDir(sessionId);
    if (!NodeFS.existsSync(dir)) return false;
    NodeFS.rmSync(dir, { recursive: true, force: true });
    return true;
  }
}
